import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { downloadApprovedPdf } from "./source-discovery-acquisition.mjs";
import { evaluateRightsDecision } from "./rights-decision-engine.mjs";
import { extractEvidenceCandidates } from "./technical-evidence-extraction-engine.mjs";
import { bindAcquisitionToExtraction } from "./evidence-acquisition-extraction-adapter.mjs";

const execFile = promisify(execFileCallback);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const MAX_PDF_BYTES = 25 * 1024 * 1024;

async function extractPdfTextFromBytes(bytes) {
  const directory = await mkdtemp(join(tmpdir(), "roboscopia-pdf-"));
  const filePath = join(directory, "acquired.pdf");
  try {
    await writeFile(filePath, bytes, { flag: "wx", mode: 0o600 });
    const { stdout } = await execFile("pdftotext", ["-layout", "-enc", "UTF-8", filePath, "-"], {
      timeout: 30_000, maxBuffer: 12 * 1024 * 1024, windowsHide: true, encoding: "utf8",
    });
    if (!stdout.trim()) throw new Error("PDF_HAS_NO_SELECTABLE_TEXT_OCR_NOT_ENABLED");
    return stdout;
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("PDFTOTEXT_NOT_AVAILABLE_POPPLER_REQUIRED");
    if (error.killed || error.code === "ETIMEDOUT") throw new Error("PDF_TEXT_EXTRACTION_TIMEOUT");
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/**
 * Execute the bounded, rights-gated path:
 * exact registered PDF -> DOWNLOAD approval -> actual bytes/SHA-256 ->
 * separate PROCESS approval -> parser -> provenance binding.
 *
 * The parser is injectable for deterministic tests; production defaults to
 * Poppler pdftotext. No registry/catalog writes or publication occur here.
 */
export async function runVerifiedPdfToEvidencePipeline({
  candidate,
  sourceRegistry,
  documentRegistry,
  fetchImpl = fetch,
  extractPdfText = extractPdfTextFromBytes,
  now = () => new Date().toISOString(),
  minIntervalMs = 1500,
  lastRequestByHost = new Map(),
} = {}) {
  if (!candidate || !Array.isArray(sourceRegistry?.sources) ||
      !Array.isArray(sourceRegistry?.records) || !Array.isArray(documentRegistry?.sources)) {
    throw new TypeError("EXACT_CANDIDATE_AND_CANONICAL_REGISTRIES_REQUIRED");
  }
  const source = sourceRegistry.sources.find((item) => item?.id === candidate.sourceId);
  const document = documentRegistry.sources.find((item) => item?.id === candidate.documentId);
  if (!source || !document || document.canonicalSourceId !== source.id ||
      document.downloadUrl !== candidate.url || document.officialHost !== candidate.host ||
      candidate.robotsAllowed !== true) {
    throw new Error("CANONICAL_SOURCE_DOCUMENT_OR_ROBOTS_BINDING_FAILED");
  }
  if (document.documentType !== "pdf") throw new Error("REGISTERED_DOCUMENT_IS_NOT_PDF");
  const modelIds = Array.isArray(document.modelIds) ? document.modelIds : [];
  if (modelIds.length !== 1) throw new Error("DOCUMENT_MODEL_IDENTITY_NOT_UNIQUE");
  const modelMatches = sourceRegistry.records.filter((item) => item?.id === modelIds[0]);
  if (modelMatches.length !== 1 || typeof modelMatches[0].model !== "string" ||
      typeof modelMatches[0].manufacturerId !== "string") {
    throw new Error("CANONICAL_MODEL_RECORD_NOT_UNIQUE_OR_INCOMPLETE");
  }
  const model = modelMatches[0];

  const acquired = await downloadApprovedPdf(candidate, {
    fetchImpl, sourceRegistry, documentRegistry, now: () => Date.parse(now()),
    minIntervalMs, lastRequestByHost,
  });
  const bytes = acquired.bytes;
  if (!Buffer.isBuffer(bytes) || bytes.length < 8 || bytes.length > MAX_PDF_BYTES ||
      bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new Error("ACQUIRED_PDF_BYTES_INVALID");
  }
  const actualSha256 = sha256(bytes);
  if (actualSha256 !== acquired.metadata.sha256) throw new Error("ACQUISITION_RECEIPT_HASH_MISMATCH");

  const processDecision = evaluateRightsDecision({
    source,
    document: {
      id: document.id, sourceId: source.id, assetId: document.assetId,
      sha256: actualSha256, rightsEvidence: document.rightsEvidence,
    },
    operation: "PROCESS",
    context: {},
    now: now(),
  });
  if (processDecision.status !== "APPROVED") {
    throw new Error("PROCESS_RIGHTS_DENIED_" + (processDecision.reasonCodes?.[0] ?? "UNKNOWN"));
  }

  const text = await extractPdfText(bytes);
  const extractionReport = extractEvidenceCandidates({
    text,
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

  const acquisitionReport = {
    schemaVersion: "1.0.0",
    acquisitionStatus: "locally_processed_after_reviewer_permission",
    source: {
      sourceId: source.id,
      evidenceDocumentId: document.id,
      sourcePageUrl: document.sourcePageUrl,
      downloadUrl: document.downloadUrl,
    },
    localDocument: {
      fileName: document.title ?? document.id,
      byteSize: bytes.length,
      sha256: actualSha256,
      sourceCaptureTimestamp: null,
      sourceCaptureTimestampStatus: "not_recorded",
      sourceCaptureMethod: null,
      processedAt: now(),
      contentType: "application/pdf",
      pageCount: extractionReport.document.pageCount,
    },
    rightsReview: {
      processingPermitted: true,
      reviewer: source.rights.reviewedBy,
      note: source.rights.basis,
      redistribution: source.rights.redistributionPermitted ?? "unknown",
      reviewedAt: source.rights.reviewedAt,
      processDecision,
      downloadDecision: acquired.metadata.rightsDecision,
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
  const binding = bindAcquisitionToExtraction({ acquisitionReport, extractionReport });
  return {
    schemaVersion: "1.0.0",
    status: binding.status === "bound_for_review" ? "BOUND_FOR_REVIEW" : "QUARANTINED",
    sourceId: source.id,
    documentId: document.id,
    modelId: model.id,
    acquisition: {
      sourceUrl: acquired.metadata.sourceUrl,
      finalUrl: acquired.metadata.finalUrl,
      byteSize: bytes.length,
      sha256: actualSha256,
      downloadRightsDecision: acquired.metadata.rightsDecision,
      processRightsDecision: processDecision,
    },
    extraction: {
      pageCount: extractionReport.document.pageCount,
      candidateCount: extractionReport.counts.candidates,
      candidateFields: extractionReport.counts.candidateFields,
      candidates: extractionReport.candidates,
    },
    binding,
    policy: {
      downloadAndProcessRightsCheckedSeparately: true,
      factualVerificationPerformed: false,
      automaticApproval: false,
      publicationEligible: false,
      catalogMutationAllowed: false,
      catalogMutated: false,
      originalPdfPersisted: false,
    },
  };
}
