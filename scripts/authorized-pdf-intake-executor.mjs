import { resolvePdfIntakeHandoff } from "../adapters/pdf-intake-handoff.mjs";
import { runVerifiedPdfToEvidencePipeline } from "./verified-pdf-to-evidence-pipeline.mjs";

const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);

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

  return async function execute(candidate, executionContext) {
    let persistenceContext = {};
    if (executionContext !== undefined) {
      if (!plain(executionContext) ||
          !JOB_ID.test(executionContext.jobId || "") ||
          !Number.isSafeInteger(executionContext.claimVersion) || executionContext.claimVersion < 1 ||
          executionContext.idempotencyKey !== executionContext.jobId ||
          Object.keys(executionContext).some(key => !["jobId", "claimVersion", "idempotencyKey"].includes(key))) {
        throw new TypeError("PDF_INTAKE_EXECUTION_CONTEXT_INVALID");
      }
      persistenceContext = {
        jobId: executionContext.jobId,
        claimVersion: executionContext.claimVersion,
        idempotencyKey: executionContext.idempotencyKey,
      };
    }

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

    // Persist both review-bound and quarantined outcomes. A downloaded document
    // that fails extraction/binding still needs an auditable, compact report.
    const persisted = await persistReport({
      ...persistenceContext,
      sourceId: report.sourceId,
      documentId: report.documentId,
      modelId: report.modelId,
      status: report.status,
      acquisition: report.acquisition,
      extraction: report.extraction,
      binding: report.binding,
      policy: report.policy,
      generatedAt: now(),
    }) === true;

    if (report.status !== "BOUND_FOR_REVIEW") {
      return {
        status: "quarantined",
        handoff,
        report,
        networkRequestPerformed: true,
        extractionPerformed: true,
        persisted,
        publication: false,
        catalogMutation: false,
        factualVerification: false,
        originalPdfPersisted: false,
      };
    }

    return {
      status: "bound_for_review",
      handoff,
      report,
      networkRequestPerformed: true,
      extractionPerformed: true,
      persisted,
      publication: false,
      catalogMutation: false,
      factualVerification: false,
      originalPdfPersisted: false,
    };
  };
}
