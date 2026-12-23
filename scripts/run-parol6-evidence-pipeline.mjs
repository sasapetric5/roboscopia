import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { extractEvidenceCandidates } from "./technical-evidence-extraction-engine.mjs";
import { runParol6EvidencePipeline } from "./parol6-evidence-pipeline.mjs";
import { evaluateEvidencePackageRights } from "./evidence-package-rights-adapter.mjs";
import { buildParol6PdfReproducibilityReport } from "./parol6-pdf-reproducibility.mjs";

const execFileAsync = promisify(execFile);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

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

function argsFrom(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--help") { args.help = true; continue; }
    if (!["--pdf", "--output"].includes(token)) throw new Error("Supported arguments: --pdf <local.pdf> [--output <report.json>]");
    const value = argv[++i];
    if (!value || value.startsWith("--")) throw new Error("Missing value for " + token);
    args[token.slice(2)] = value;
  }
  return args;
}

/**
 * Create a receipt from the exact locally processed bytes and canonical registry.
 * Capture time is copied only from explicit package provenance; it is never
 * inferred from libraryAddedAt or processedAt.
 */
export function buildParol6AcquisitionReceipt({
  evidencePackage, canonicalSource, actualSha256, byteSize, pageCount,
  extractionReport, processedAt = new Date().toISOString(),
} = {}) {
  if (!evidencePackage?.document || !canonicalSource || !extractionReport ||
      !/^[a-f0-9]{64}$/i.test(String(actualSha256 ?? "")) ||
      !Number.isSafeInteger(byteSize) || byteSize < 8 ||
      !Number.isSafeInteger(pageCount) || pageCount < 1 ||
      actualSha256.toLowerCase() !== evidencePackage.document.sha256?.toLowerCase() ||
      canonicalSource.id !== evidencePackage.document.sourceId) {
    throw new Error("Cannot issue PAROL6 acquisition receipt: exact document/source identity is incomplete or mismatched.");
  }
  const rightsDecision = evaluateEvidencePackageRights({
    evidencePackage, canonicalSource, operation: "PROCESS", now: processedAt,
  });
  if (rightsDecision.status !== "APPROVED") {
    throw new Error("Cannot issue PAROL6 acquisition receipt: PROCESS rights are not approved (" +
      rightsDecision.reasonCodes.join(", ") + ").");
  }
  const rights = canonicalSource.rights;
  return {
    schemaVersion: "1.0.0",
    acquisitionStatus: "locally_processed_after_reviewer_permission",
    source: {
      sourceId: canonicalSource.id,
      evidenceDocumentId: evidencePackage.id,
      manufacturer: canonicalSource.manufacturer ?? null,
      title: evidencePackage.document.title,
      sourcePageUrl: canonicalSource.canonicalUrl ?? canonicalSource.url,
      downloadUrl: canonicalSource.url ?? canonicalSource.canonicalUrl,
      registryRevision: evidencePackage.document.revision ?? null,
      registryExpectedLocator: null,
    },
    localDocument: {
      fileName: evidencePackage.document.localFileName,
      byteSize,
      sha256: actualSha256.toLowerCase(),
      sourceCaptureTimestamp: evidencePackage.document.sourceCaptureTimestamp ?? null,
      sourceCaptureTimestampStatus: evidencePackage.document.sourceCaptureTimestampStatus ?? null,
      sourceCaptureMethod: evidencePackage.document.sourceCaptureMethod ?? null,
      processedAt,
      contentType: "application/pdf",
      pageCount,
    },
    rightsReview: {
      processingPermitted: true,
      reviewer: rights.reviewedBy,
      note: rights.basis,
      redistribution: rights.redistributionPermitted ?? "unknown",
      reviewedAt: rights.reviewedAt,
    },
    extraction: extractionReport,
    verification: {
      factualVerification: "not_performed",
      exactSourceLocatorReview: "required",
      humanApproval: "pending_exception_only",
      catalogMutation: false,
      originalPdfCopiedToRepository: false,
    },
  };
}

// Read-only pilot runner; the matching workflow downloads the PDF ephemerally and uploads reports only.
export async function runLocalParol6Pipeline({ pdfPath, outputPath } = {}) {
  if (!pdfPath) throw new TypeError("A locally held PAROL6 PDF path is required.");
  const absolutePdf = resolve(pdfPath);
  const bytes = await readFile(absolutePdf);
  if (bytes.length < 8 || bytes.length > 25 * 1024 * 1024 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new Error("Input must be a valid local PDF no larger than 25 MB.");
  }
  const packagePath = resolve("data/evidence-packages/source-robotics-parol6-release1-2026-a.json");
  const databasePath = resolve("data/robots.json");
  const [evidencePackage, db] = await Promise.all([
    readFile(packagePath, "utf8").then(JSON.parse),
    readFile(databasePath, "utf8").then(JSON.parse),
  ]);
  const actualSha = sha256(bytes);
  if (actualSha !== evidencePackage.document.sha256) {
    throw new Error("Local PDF SHA-256 does not match the registered PAROL6 Evidence Package.");
  }
  const modelRecord = db.records.find((record) => record?.id === "parol6");
  if (!modelRecord || modelRecord.model !== "PAROL6" || !modelRecord.manufacturerId) {
    throw new Error("Canonical PAROL6 model identity is incomplete; extraction is blocked.");
  }
  const canonicalSource = db.sources.find((item) => item.id === evidencePackage.document.sourceId);
  if (!canonicalSource) throw new Error("Registered PAROL6 canonical source was not found.");

  // Do not invoke a text extractor until the exact package/source has current
  // PROCESS authorization. Hashing the local bytes above is identity checking,
  // not extraction; the Rights stage will independently re-check later.
  const processedAt = new Date().toISOString();
  const preflightRights = evaluateEvidencePackageRights({
    evidencePackage, canonicalSource, operation: "PROCESS", now: processedAt,
  });
  if (preflightRights.status !== "APPROVED") {
    throw new Error("PAROL6 extraction blocked before pdftotext: PROCESS rights are not approved (" +
      preflightRights.reasonCodes.join(", ") + ").");
  }
  const { stdout } = await execFileAsync("pdftotext", ["-layout", "-enc", "UTF-8", absolutePdf, "-"], {
    encoding: "utf8", timeout: 30_000, maxBuffer: 12 * 1024 * 1024, windowsHide: true,
  });
  if (!stdout.trim()) throw new Error("No selectable PDF text was extracted; OCR is not enabled in this pilot.");
  let extractionReport = extractEvidenceCandidates({
    text: stdout,
    documentContentType: "application/pdf",
    documentSha256: actualSha,
    documentName: evidencePackage.document.localFileName,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    documentId: evidencePackage.id,
    modelId: modelRecord.id,
    modelName: modelRecord.model,
    manufacturerId: modelRecord.manufacturerId,
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  const rawCandidateCount = extractionReport.candidates.length;
  const allowedPages = registeredLocatorPages(evidencePackage);
  const candidatesWithoutPage = extractionReport.candidates.filter((candidate) =>
    !Number.isInteger(candidate.evidenceLocator?.page));
  if (candidatesWithoutPage.length) {
    throw new Error("PAROL6 extraction produced candidates without a numeric PDF page locator.");
  }
  const excludedOutOfScopeCandidates = extractionReport.candidates.filter((candidate) =>
    !allowedPages.has(candidate.evidenceLocator.page));
  const scopedCandidates = extractionReport.candidates.filter((candidate) =>
    allowedPages.has(candidate.evidenceLocator.page));
  extractionReport = {
    ...extractionReport,
    candidates: scopedCandidates,
    counts: {
      ...extractionReport.counts,
      candidates: scopedCandidates.length,
      candidateFields: [...new Set(scopedCandidates.map((candidate) => candidate.field))],
    },
  };
  const acquisitionReport = buildParol6AcquisitionReceipt({
    evidencePackage, canonicalSource, actualSha256: actualSha,
    byteSize: bytes.length, pageCount: extractionReport.document.pageCount,
    extractionReport,
    processedAt,
  });
  const result = runParol6EvidencePipeline({ evidencePackage, canonicalSource, db, extractionReport, acquisitionReport });
  // Keep configuration identity out of the catalog matcher (the canonical record has no
  // normalized configuration entity yet), but independently verify it for PDF locators.
  const reproducibilityExtractionReport = extractEvidenceCandidates({
    text: stdout,
    documentContentType: "application/pdf",
    documentSha256: actualSha,
    documentName: evidencePackage.document.localFileName,
    documentId: evidencePackage.id,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    modelId: modelRecord.id,
    modelName: modelRecord.model,
    manufacturerId: modelRecord.manufacturerId,
    configurationId: "control board v2.0",
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  const reproducibilityReport = buildParol6PdfReproducibilityReport({
    evidencePackage,
    extractionReport: reproducibilityExtractionReport,
  });
  const report = {
    ...result,
    reproducibilityReport,
    extractionDiagnostics: {
      actualPdfSha256: actualSha,
      actualPdfBytes: bytes.length,
      actualPdfPages: extractionReport.document.pageCount,
      extractionVersion: extractionReport.extractionVersion,
      rawCandidateCount,
      excludedOutOfScopeCandidateCount: excludedOutOfScopeCandidates.length,
      excludedOutOfScopeCandidates: excludedOutOfScopeCandidates.map((candidate) => ({
        field: candidate.field,
        extractedValue: candidate.extractedValue,
        evidenceLocator: candidate.evidenceLocator,
      })),
      candidateCount: extractionReport.counts.candidates,
      candidateFields: extractionReport.counts.candidateFields,
      candidates: extractionReport.candidates,
    },
  };
  if (outputPath) {
    const destination = resolve(outputPath);
    await writeFile(destination, JSON.stringify(report, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
    return { report, outputPath: destination };
  }
  return { report, outputPath: null };
}

async function main() {
  const args = argsFrom(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Usage: node scripts/run-parol6-evidence-pipeline.mjs --pdf <local.pdf> [--output <report.json>]\n");
    return;
  }
  const result = await runLocalParol6Pipeline({ pdfPath: args.pdf, outputPath: args.output });
  process.stdout.write(JSON.stringify({
    status: "PILOT_REPORT_GENERATED_REVIEW_REQUIRED",
    outputPath: result.outputPath,
    extraction: result.report.extraction,
    coverage: result.report.coverage,
    policy: result.report.policy,
  }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write("PAROL6 local evidence pipeline failed: " + error.message + "\n");
    process.exitCode = 1;
  });
}
