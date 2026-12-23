import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { extractEvidenceCandidates } from "../../scripts/technical-evidence-extraction-engine.mjs";
import { evaluateEvidencePackageRights } from "../../scripts/evidence-package-rights-adapter.mjs";
import { buildParol6AcquisitionReceipt } from "../../scripts/run-parol6-evidence-pipeline.mjs";

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_TEXT_BYTES = 12 * 1024 * 1024;
const PROCESS_TIMEOUT_MS = 30_000;

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function registeredLocatorPages(evidencePackage) {
  const pages = new Set();
  const pattern = /pp?\.\s*(\d+)(?:\s*[–—-]\s*(\d+))?/gi;
  for (const claim of evidencePackage.extraction.claims) {
    for (const match of String(claim.locator ?? "").matchAll(pattern)) {
      const start = Number(match[1]);
      const end = Number(match[2] ?? match[1]);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end - start > 20) continue;
      for (let page = start; page <= end; page++) pages.add(page);
    }
  }
  return pages;
}

function abortError() {
  return new Error("PAROL6_EXTRACTION_CANCELLED");
}

/** Run pdftotext using stdin: no caller-controlled filesystem path is accepted. */
export function extractPdfTextFromBytes(bytes, {
  signal,
  timeoutMs = PROCESS_TIMEOUT_MS,
  command = "pdftotext",
} = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 8 || bytes.length > MAX_PDF_BYTES) {
    throw new TypeError("PAROL6_PDF_BYTES_INVALID");
  }
  if (signal?.aborted) return Promise.reject(abortError());

  return new Promise((resolve, reject) => {
    const child = spawn(command, ["-layout", "-enc", "UTF-8", "-", "-"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let settled = false;
    let timer;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve(value);
    };
    const onAbort = () => {
      child.kill("SIGKILL");
      finish(abortError());
    };

    timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new Error("PAROL6_PDF_TEXT_EXTRACTION_TIMEOUT"));
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", error => finish(new Error("PAROL6_PDF_TEXT_EXTRACTOR_UNAVAILABLE:" + error.message)));
    child.stdout.on("data", chunk => {
      stdout = Buffer.concat([stdout, chunk]);
      if (stdout.length > MAX_TEXT_BYTES) {
        child.kill("SIGKILL");
        finish(new Error("PAROL6_PDF_TEXT_OUTPUT_LIMIT"));
      }
    });
    child.stderr.on("data", chunk => {
      if (stderr.length < 64 * 1024) stderr = Buffer.concat([stderr, chunk]).subarray(0, 64 * 1024);
    });
    child.on("close", code => {
      if (settled) return;
      if (signal?.aborted) return finish(abortError());
      if (code !== 0) return finish(new Error("PAROL6_PDF_TEXT_EXTRACTION_FAILED:" + code + ":" + stderr.toString("utf8").slice(0, 500)));
      const text = stdout.toString("utf8");
      if (!text.trim()) return finish(new Error("PAROL6_PDF_TEXT_EMPTY_OR_OCR_REQUIRED"));
      finish(null, text);
    });
    child.stdin.on("error", error => {
      if (!settled) finish(new Error("PAROL6_PDF_INPUT_PIPE_FAILED:" + error.message));
    });
    child.stdin.end(Buffer.from(bytes));
  });
}

/**
 * Trusted, job-scoped executor for an already-held local PDF.
 * intakeStore.readLocalPdf must resolve only from the isolated VM's private
 * intake area; it must never fetch a URL or accept a path from a job payload.
 * extractPdfText is mandatory and must be bound to DeerFlow's isolated AIO
 * sandbox. The exported spawn-based helper below is local-only and must not be
 * used as the production sandbox boundary.
 */
export function createParol6LocalPdfExecutor({
  evidencePackage,
  db,
  canonicalSource,
  intakeStore,
  now = () => new Date().toISOString(),
  extractPdfText,
} = {}) {
  if (!evidencePackage?.document || !Array.isArray(db?.records) || !Array.isArray(db?.sources) ||
      typeof intakeStore?.readLocalPdf !== "function" || typeof now !== "function" ||
      typeof extractPdfText !== "function") {
    throw new TypeError("PAROL6_LOCAL_PDF_EXECUTOR_DEPENDENCIES_REQUIRED");
  }
  const sourceMatches = db.sources.filter(source => source?.id === evidencePackage.document.sourceId);
  if (sourceMatches.length !== 1 || sourceMatches[0].id !== canonicalSource?.id ||
      JSON.stringify(sourceMatches[0]) !== JSON.stringify(canonicalSource)) {
    throw new Error("PAROL6_LOCAL_PDF_EXECUTOR_CANONICAL_SOURCE_MISMATCH");
  }
  const model = db.records.find(record => record?.id === "parol6");
  if (!model || model.model !== "PAROL6" || !model.manufacturerId) {
    throw new Error("PAROL6_LOCAL_PDF_EXECUTOR_MODEL_IDENTITY_INVALID");
  }

  return async function extractAndAcquire({ jobId, sourceId, signal } = {}) {
    if (signal?.aborted) throw abortError();
    if (typeof jobId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(jobId) ||
        sourceId !== evidencePackage.document.sourceId) {
      throw new Error("PAROL6_LOCAL_PDF_EXECUTOR_JOB_SOURCE_INVALID");
    }

    // Recheck the exact, narrowly scoped PROCESS grant before reading or parsing.
    const processedAt = now();
    const rights = evaluateEvidencePackageRights({
      evidencePackage, canonicalSource, operation: "PROCESS", now: processedAt,
    });
    if (rights.status !== "APPROVED") {
      throw new Error("PAROL6_PROCESS_RIGHTS_NOT_APPROVED:" + rights.reasonCodes.join(","));
    }

    const intake = await intakeStore.readLocalPdf({ jobId, sourceId, signal });
    if (signal?.aborted) throw abortError();
    const bytes = intake?.bytes instanceof Uint8Array ? intake.bytes : null;
    if (!bytes || bytes.length < 8 || bytes.length > MAX_PDF_BYTES ||
        Buffer.from(bytes).subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("PAROL6_LOCAL_INTAKE_PDF_INVALID");
    }
    if (intake.fileName !== evidencePackage.document.localFileName) {
      throw new Error("PAROL6_LOCAL_INTAKE_FILENAME_MISMATCH");
    }
    const actualSha = sha256(bytes);
    if (actualSha !== evidencePackage.document.sha256.toLowerCase()) {
      throw new Error("PAROL6_LOCAL_PDF_SHA256_MISMATCH");
    }

    const text = await extractPdfText(bytes, {
      signal,
      jobId,
      sourceId,
      documentId: evidencePackage.id,
      sha256: actualSha,
      pageCount: evidencePackage.document.pageCount,
    });
    if (signal?.aborted) throw abortError();
    const extractionReport = extractEvidenceCandidates({
      text,
      documentContentType: "application/pdf",
      documentSha256: actualSha,
      documentName: evidencePackage.document.localFileName,
      sourceUrl: evidencePackage.document.sourceUrl,
      sourceId: evidencePackage.document.sourceId,
      documentId: evidencePackage.id,
      modelId: model.id,
      modelName: model.model,
      manufacturerId: model.manufacturerId,
      documentRevision: evidencePackage.document.revision,
      documentDate: evidencePackage.document.publishedDate,
    });

    const allowedPages = registeredLocatorPages(evidencePackage);
    if (extractionReport.candidates.some(candidate => !Number.isInteger(candidate.evidenceLocator?.page))) {
      throw new Error("PAROL6_EXTRACTION_CANDIDATE_PAGE_LOCATOR_REQUIRED");
    }
    const excluded = extractionReport.candidates.filter(candidate => !allowedPages.has(candidate.evidenceLocator.page));
    const scoped = extractionReport.candidates.filter(candidate => allowedPages.has(candidate.evidenceLocator.page));
    const scopedReport = {
      ...extractionReport,
      candidates: scoped,
      counts: {
        ...extractionReport.counts,
        candidates: scoped.length,
        candidateFields: [...new Set(scoped.map(candidate => candidate.field))],
      },
    };
    const pageCount = scopedReport.document?.pageCount;
    if (!Number.isSafeInteger(pageCount) || pageCount !== evidencePackage.document.pageCount) {
      throw new Error("PAROL6_LOCAL_PDF_PAGE_COUNT_MISMATCH");
    }
    const acquisitionReport = buildParol6AcquisitionReceipt({
      evidencePackage,
      canonicalSource,
      actualSha256: actualSha,
      byteSize: bytes.length,
      pageCount,
      extractionReport: scopedReport,
      processedAt,
    });
    return {
      extractionReport: scopedReport,
      acquisitionReport,
      diagnostics: {
        actualPdfSha256: actualSha,
        actualPdfBytes: bytes.length,
        actualPdfPages: pageCount,
        rawCandidateCount: extractionReport.candidates.length,
        excludedOutOfScopeCandidateCount: excluded.length,
        candidateCount: scoped.length,
      },
    };
  };
}

export const PAROL6_LOCAL_PDF_EXECUTOR_LIMITS = Object.freeze({
  maxPdfBytes: MAX_PDF_BYTES,
  maxTextBytes: MAX_TEXT_BYTES,
  processTimeoutMs: PROCESS_TIMEOUT_MS,
});
