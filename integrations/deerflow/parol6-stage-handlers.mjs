import { evaluateEvidencePackageRights } from "../../scripts/evidence-package-rights-adapter.mjs";
import {
  runParol6ResearchStage,
  runParol6ExtractionStage,
  runParol6EvidenceStage,
  runParol6RightsStage,
  runParol6ReviewStage,
} from "../../scripts/parol6-stage-engine.mjs";
import { createParol6LocalPdfExecutor } from "./parol6-local-pdf-executor.mjs";
import { createParol6PrivateIntakeStore } from "./parol6-private-intake-store.mjs";

const STEPS = ["research", "extraction", "evidence", "rights", "review"];

function priorRef(priorResults, step) {
  const result = priorResults.find(item => item?.step === step);
  if (!result?.artifactRef) throw new Error("PAROL6_PRIOR_ARTIFACT_REF_REQUIRED:" + step);
  return result.artifactRef;
}

function saveStage(artifactStore, jobId, step, result) {
  if (result.status !== "passed") {
    return { status: result.status, reasonCode: result.reasonCode || "STAGE_QUARANTINED" };
  }
  const saved = artifactStore.put({ jobId, step, value: result.artifact });
  return Promise.resolve(saved).then(({ artifactRef }) => ({
    status: "passed",
    summary: step + " stage completed; artifact checkpointed",
    artifactRef,
  }));
}

/**
 * Creates trusted, fixed DeerFlow handlers for the five PAROL6 stages.
 * extractAndAcquire is the only runtime-specific boundary: it must process an
 * already-held local document and return the report/receipt. It is called only
 * after the verified Research artifact carries an approved PROCESS decision.
 */
export function createParol6StageHandlers({
  evidencePackage,
  db,
  canonicalSource,
  artifactStore,
  extractAndAcquire,
} = {}) {
  if (!evidencePackage?.id || !Array.isArray(db?.sources) || !artifactStore ||
      typeof artifactStore.put !== "function" || typeof artifactStore.get !== "function" ||
      typeof extractAndAcquire !== "function") {
    throw new TypeError("PAROL6_STAGE_HANDLER_DEPENDENCIES_REQUIRED");
  }
  if (evidencePackage.document?.sourceId === undefined ||
      evidencePackage.document.sourceId !== canonicalSource?.id) {
    throw new Error("PAROL6_STAGE_HANDLER_SOURCE_MISMATCH");
  }

  return Object.freeze({
    research: async ({ jobId }) => {
      const result = runParol6ResearchStage({ evidencePackage, db, canonicalSource });
      return saveStage(artifactStore, jobId, "research", result);
    },

    extraction: async ({ jobId, priorResults, signal }) => {
      const research = await artifactStore.get({
        jobId, step: "research", artifactRef: priorRef(priorResults, "research"),
      });
      if (research.value?.processAuthorization?.operation !== "PROCESS" ||
          research.value?.processAuthorization?.status !== "APPROVED" ||
          research.value?.packageId !== evidencePackage.id) {
        throw new Error("PAROL6_PROCESS_AUTHORIZATION_REQUIRED_BEFORE_EXTRACTION");
      }
      if (signal?.aborted) throw new Error("PAROL6_EXTRACTION_CANCELLED");
      const currentRights = evaluateEvidencePackageRights({
        evidencePackage, canonicalSource, operation: "PROCESS",
      });
      if (currentRights.status !== "APPROVED") {
        throw new Error("PAROL6_PROCESS_RIGHTS_REVOKED_BEFORE_EXTRACTION:" + currentRights.reasonCodes.join(","));
      }
      const { extractionReport, acquisitionReport } = await extractAndAcquire({
        jobId, sourceId: evidencePackage.document.sourceId, evidencePackage,
        canonicalSource, researchArtifact: research.value, signal,
      });
      // A timed-out callback may settle after the queue has abandoned this run.
      // Never checkpoint its late result after cancellation.
      if (signal?.aborted) throw new Error("PAROL6_EXTRACTION_CANCELLED");
      const result = runParol6ExtractionStage({
        evidencePackage, researchArtifact: research.value, extractionReport, acquisitionReport,
      });
      // The receipt embeds the extraction report for standalone auditability.
      // The stage checkpoint stores it once, alongside a compact receipt.
      const { extraction: _embeddedExtraction, ...receiptMetadata } = acquisitionReport;
      result.artifact.acquisitionReport = receiptMetadata;
      return saveStage(artifactStore, jobId, "extraction", result);
    },

    evidence: async ({ jobId, priorResults }) => {
      const extraction = await artifactStore.get({
        jobId, step: "extraction", artifactRef: priorRef(priorResults, "extraction"),
      });
      const result = runParol6EvidenceStage({
        evidencePackage, db, extractionArtifact: extraction.value,
      });
      return saveStage(artifactStore, jobId, "evidence", result);
    },

    rights: async ({ jobId, priorResults }) => {
      const evidence = await artifactStore.get({
        jobId, step: "evidence", artifactRef: priorRef(priorResults, "evidence"),
      });
      const result = runParol6RightsStage({
        evidencePackage, db, canonicalSource, evidenceArtifact: evidence.value,
      });
      return saveStage(artifactStore, jobId, "rights", result);
    },

    review: async ({ jobId, priorResults }) => {
      const evidence = await artifactStore.get({
        jobId, step: "evidence", artifactRef: priorRef(priorResults, "evidence"),
      });
      const rights = await artifactStore.get({
        jobId, step: "rights", artifactRef: priorRef(priorResults, "rights"),
      });
      const result = runParol6ReviewStage({
        evidencePackage, evidenceArtifact: evidence.value, rightsArtifact: rights.value,
      });
      return saveStage(artifactStore, jobId, "review", result);
    },
  });
}

/**
 * Production-shaped Node/Linux composition for the isolated DeerFlow VM.
 * The intake store must be a private VM-local implementation; no queue payload
 * or caller supplies a filesystem path or URL.
 */
export function createParol6LinuxStageHandlers({
  evidencePackage,
  db,
  canonicalSource,
  artifactStore,
  intakeStore,
  intakeRoot,
  now,
  extractPdfText,
} = {}) {
  if (typeof extractPdfText !== "function") {
    throw new TypeError("PAROL6_DEERFLOW_SANDBOX_PDF_EXECUTOR_REQUIRED");
  }
  if (intakeStore && intakeRoot) throw new TypeError("PAROL6_INTAKE_STORE_OR_ROOT_REQUIRED_NOT_BOTH");
  const resolvedIntakeStore = intakeStore || (intakeRoot
    ? createParol6PrivateIntakeStore({ rootDir: intakeRoot, evidencePackage })
    : null);
  const extractAndAcquire = createParol6LocalPdfExecutor({
    evidencePackage, db, canonicalSource, intakeStore: resolvedIntakeStore,
    ...(now ? { now } : {}),
    ...(extractPdfText ? { extractPdfText } : {}),
  });
  return createParol6StageHandlers({
    evidencePackage, db, canonicalSource, artifactStore, extractAndAcquire,
  });
}

export { STEPS as PAROL6_STAGE_HANDLER_STEPS };
