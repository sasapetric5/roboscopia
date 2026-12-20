import { resolvePdfIntakeHandoff } from "../adapters/pdf-intake-handoff.mjs";
import { runVerifiedPdfToEvidencePipeline } from "./verified-pdf-to-evidence-pipeline.mjs";

/**
 * Node-only execution boundary for a discovered, rights-cleared PDF.
 * No network request is made unless the handoff resolver approves the exact
 * source/document/model and the caller invokes this executor.
 */
export function createAuthorizedPdfIntakeExecutor({
  sourceRegistry,
  documentRegistry,
  fetchImpl = fetch,
  extractPdfText,
  persistReport,
  now = () => new Date().toISOString(),
  minIntervalMs = 1500,
  lastRequestByHost = new Map(),
} = {}) {
  if (typeof extractPdfText !== "function") {
    throw new TypeError("PDF_TEXT_EXTRACTOR_REQUIRED");
  }
  if (typeof persistReport !== "function") {
    throw new TypeError("EVIDENCE_REPORT_PERSISTENCE_REQUIRED");
  }

  return async function execute(candidate) {
    const handoff = resolvePdfIntakeHandoff({
      candidate,
      documentRegistry,
      sourceRegistry,
    });
    if (handoff.status !== "ready_for_authorized_node_intake") {
      return {
        status: "held",
        handoff,
        networkRequestPerformed: false,
        extractionPerformed: false,
        persisted: false,
      };
    }

    const pipelineCandidate = {
      sourceId: handoff.sourceId,
      documentId: handoff.documentId,
      url: handoff.downloadUrl,
      host: handoff.deliveryHost,
      robotsAllowed: candidate.robotsAllowed === true,
    };

    const report = await runVerifiedPdfToEvidencePipeline({
      candidate: pipelineCandidate,
      sourceRegistry,
      documentRegistry,
      fetchImpl,
      extractPdfText,
      now,
      minIntervalMs,
      lastRequestByHost,
    });

    if (report.status !== "BOUND_FOR_REVIEW") {
      return {
        status: "quarantined",
        handoff,
        report,
        networkRequestPerformed: true,
        extractionPerformed: true,
        persisted: false,
      };
    }

    const persisted = await persistReport({
      sourceId: report.sourceId,
      documentId: report.documentId,
      modelId: report.modelId,
      status: report.status,
      acquisition: report.acquisition,
      extraction: report.extraction,
      binding: report.binding,
      policy: report.policy,
      generatedAt: now(),
    });

    return {
      status: "bound_for_review",
      handoff,
      report,
      networkRequestPerformed: true,
      extractionPerformed: true,
      persisted: persisted === true,
      publication: false,
      catalogMutation: false,
      factualVerification: false,
      originalPdfPersisted: false,
    };
  };
}
