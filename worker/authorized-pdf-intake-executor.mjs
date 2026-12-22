import { resolvePdfIntakeHandoff } from "../adapters/pdf-intake-handoff.mjs";
import { evaluateRightsDecision } from "../scripts/rights-decision-engine.mjs";
import { extractEvidenceCandidates } from "../scripts/technical-evidence-extraction-core.mjs";
import { extractPdfTextFromBytes, PDFJS_LIMITS } from "./pdfjs-text-extractor.mjs";
import { buildPdfIntelligenceBatches } from "../ai/pdf-intelligence-batch-builder.mjs";

const MAX_BYTES = PDFJS_LIMITS.maxPdfBytes;
const TIMEOUT_MS = 20_000;
const sha256 = async bytes => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
  .map(value => value.toString(16).padStart(2, "0")).join("");
const fail = code => Object.assign(new Error(code), { code });

async function acquirePdf(url, expectedHost, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let current = new URL(url);
    for (let hop = 0; hop <= 3; hop++) {
      if (current.protocol !== "https:" || current.hostname !== expectedHost ||
          current.username || current.password || current.port) throw fail("PDF_UNSAFE_REDIRECT");
      const response = await fetchImpl(current, {
        method: "GET", redirect: "manual", signal: controller.signal,
        headers: { accept: "application/pdf", "user-agent": "ROBOSCOPIA-ResearchBot/1.0" },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location || hop === 3) throw fail("PDF_REDIRECT_LIMIT");
        current = new URL(location, current);
        continue;
      }
      if (!response.ok) throw fail("PDF_HTTP_ERROR");
      const contentLength = Number(response.headers.get("content-length") || 0);
      if (contentLength > MAX_BYTES) throw fail("PDF_SIZE_OUT_OF_BOUNDS");
      const reader = response.body?.getReader();
      if (!reader) throw fail("PDF_BODY_MISSING");
      const chunks = [];
      let size = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > MAX_BYTES) {
            await reader.cancel();
            throw fail("PDF_SIZE_OUT_OF_BOUNDS");
          }
          chunks.push(part.value);
        }
      } finally {
        reader.releaseLock?.();
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      if (bytes.length < 8 || new TextDecoder("ascii").decode(bytes.subarray(0, 5)) !== "%PDF-") {
        throw fail("PDF_SIGNATURE_INVALID");
      }
      const type = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (type && !["application/pdf", "application/octet-stream"].includes(type)) throw fail("PDF_CONTENT_TYPE_INVALID");
      return { bytes, finalUrl: current.toString() };
    }
    throw fail("PDF_REDIRECT_LIMIT");
  } catch (error) {
    if (error?.name === "AbortError") throw fail("PDF_FETCH_TIMEOUT");
    throw error;
  } finally { clearTimeout(timer); }
}

/**
 * Worker-native, bounded PDF intake. All external effects are injected and
 * every successful extraction remains unverified and review-bound.
 */
export function createWorkerAuthorizedPdfIntakeExecutor({
  sourceRegistry, documentRegistry, fetchImpl = fetch,
  persistReport, persistIntelligenceBatch, parser = extractPdfTextFromBytes, now = () => new Date().toISOString(),
} = {}) {
  if (typeof persistReport !== "function") throw new TypeError("PDF_REPORT_PERSISTENCE_REQUIRED");
  if (typeof persistIntelligenceBatch !== "function") throw new TypeError("PDF_INTELLIGENCE_BATCH_PERSISTENCE_REQUIRED");
  return async (candidate, context = {}) => {
    const handoff = resolvePdfIntakeHandoff({ candidate, documentRegistry, sourceRegistry });
    if (handoff.status !== "ready_for_authorized_node_intake") {
      return { status: "held", handoff, persisted: false };
    }
    const source = sourceRegistry.sources.find(item => item.id === handoff.sourceId);
    const document = documentRegistry.sources.find(item => item.id === handoff.documentId);
    const model = sourceRegistry.records.find(item => item.id === handoff.modelId);
    const verifiedRange = context.verifiedRange;
    let bytes = null;
    let parsed = null;
    let finalUrl = handoff.downloadUrl;
    let actualSha256;
    if (verifiedRange) {
      const manifest = verifiedRange.manifest;
      if (!manifest || manifest.status !== "complete" || manifest.coverageComplete !== true ||
          manifest.sha256 !== handoff.documentSha256 || manifest.sha256 !== verifiedRange.sha256 ||
          manifest.jobId !== context.jobId || manifest.sourceId !== handoff.sourceId ||
          manifest.documentId !== handoff.documentId || manifest.sourceUrl !== handoff.downloadUrl ||
          manifest.sourceHost !== handoff.deliveryHost.toLowerCase() ||
          !Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes <= MAX_BYTES ||
          manifest.totalBytes > 32 * 1024 * 1024 ||
          manifest.coverageStart !== 0 || manifest.coverageEnd !== manifest.totalBytes - 1 ||
          manifest.coveredBytes !== manifest.totalBytes ||
          !/^[a-f0-9]{64}$/.test(manifest.sha256) ||
          !Array.isArray(verifiedRange.parsed?.pages) ||
          verifiedRange.parsed.pageCount !== verifiedRange.parsed.pages.length ||
          verifiedRange.parsed.pages.length < 1 || verifiedRange.parsed.pages.length > PDFJS_LIMITS.maxPages ||
          verifiedRange.parsed.pages.some((page, index) => page?.pageNumber !== index + 1 || typeof page.text !== "string")) {
        throw fail("PDF_VERIFIED_RANGE_BINDING_INVALID");
      }
      actualSha256 = manifest.sha256;
      parsed = verifiedRange.parsed;
    } else {
      const acquired = await acquirePdf(handoff.downloadUrl, handoff.deliveryHost, fetchImpl);
      bytes = acquired.bytes;
      finalUrl = acquired.finalUrl;
      actualSha256 = await sha256(bytes);
    }
    if (actualSha256 !== handoff.documentSha256) throw fail("PDF_SHA256_MISMATCH");

    const processDecision = evaluateRightsDecision({
      source,
      document: {
        id: document.id, sourceId: source.id, assetId: document.assetId,
        sha256: actualSha256, rightsEvidence: document.rightsEvidence,
      },
      operation: "PROCESS", context: {}, now: now(),
    });
    if (processDecision.status !== "APPROVED") {
      return { status: "held", handoff: { ...handoff, reasonCodes: processDecision.reasonCodes },
        persisted: false, processDecision };
    }

    if (!parsed) parsed = await parser(bytes);
    const extraction = extractEvidenceCandidates({
      text: parsed.pages.map(page => page.text).join("\f"),
      documentContentType: "application/pdf",
      documentSha256: actualSha256,
      documentName: document.title ?? document.id,
      documentId: document.id,
      sourceUrl: candidate.url,
      sourceId: source.id,
      relatedSourceIds: document.relatedSourceIds ?? [],
      modelId: model.id,
      modelName: model.model,
      manufacturerId: model.manufacturerId,
      documentRevision: document.revision ?? null,
      documentDate: document.documentDate ?? null,
    });
    if (extraction.candidates.length === 0 || extraction.candidates.length > 100) {
      return { status: "held", handoff: { ...handoff, reasonCodes: [
        extraction.candidates.length === 0 ? "PDF_NO_EVIDENCE_CANDIDATES" : "PDF_EVIDENCE_CANDIDATE_LIMIT_EXCEEDED",
      ] }, persisted: false };
    }
    let intelligenceBatches;
    try {
      intelligenceBatches = buildPdfIntelligenceBatches({
        identity: {
          jobId: context.jobId, sourceId: source.id, documentId: document.id,
          documentSha256: actualSha256,
        },
        pages: parsed.pages,
      });
    } catch (error) {
      if (typeof error?.code === "string" && error.code.startsWith("PDF_INTELLIGENCE_")) {
        return {
          status: "held",
          handoff: { ...handoff, reasonCodes: [error.code] },
          persisted: false,
        };
      }
      throw error;
    }
    for (const batch of intelligenceBatches) {
      const stored = await persistIntelligenceBatch(batch, {
        jobId: context.jobId, claimVersion: context.claimVersion,
      });
      if (stored !== true) throw fail("PDF_INTELLIGENCE_BATCH_PERSISTENCE_FAILED");
    }

    const report = {
      schemaVersion: 1, jobId: context.jobId, claimVersion: context.claimVersion,
      sourceId: source.id, documentId: document.id, modelId: model.id,
      sourceUrl: candidate.url, finalUrl, documentSha256: actualSha256,
      pageCount: extraction.document.pageCount,
      candidateCount: extraction.candidates.length,
      candidates: extraction.candidates,
      generatedAt: now(),
      policy: {
        reviewStatus: "extracted_unverified", factualVerification: false,
        automaticApproval: false, catalogMutation: false, publication: false,
        originalPdfPersisted: false, publicDisplayRightsImplied: false,
      },
    };
    if (new TextEncoder().encode(JSON.stringify(report)).byteLength > 48_000) {
      return { status: "held", handoff: { ...handoff, reasonCodes: ["PDF_EVIDENCE_REPORT_SIZE_LIMIT_EXCEEDED"] }, persisted: false };
    }
    const persisted = await persistReport(report);
    if (persisted !== true) throw fail("PDF_REPORT_PERSISTENCE_FAILED");
    return {
      status: "bound_for_review", persisted: true,
      report: {
        documentId: document.id, modelId: model.id,
        documentSha256: actualSha256,
        candidateCount: extraction.candidates.length,
        intelligenceBatchCount: intelligenceBatches.length,
        acquisition: { sha256: actualSha256 },
        binding: { candidateCount: extraction.candidates.length },
      },
      handoff, publication: false, catalogMutation: false, factualVerification: false,
    };
  };
}
