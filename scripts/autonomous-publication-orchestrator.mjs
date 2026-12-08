import { buildAutonomousPublicationGates } from "./autonomous-publication-gate-adapter.mjs";
import { processPublicationCandidate } from "./autonomous-publication-controller.mjs";

/**
 * End-to-end orchestration seam: evaluate real upstream reports, then pass the
 * resulting ten gates to the fail-closed publication controller.
 */
export async function runAutonomousPublication({
  candidate,
  sourceVerificationReport,
  matchingReport,
  rightsDecisions = [],
  mediaOperationDecisions = [],
  qualityGates = {},
  publish,
  recordAudit,
  enqueueHumanReview,
  now,
} = {}) {
  const gateReport = buildAutonomousPublicationGates({
    candidate,
    sourceVerificationReport,
    matchingReport,
    rightsDecisions,
    mediaOperationDecisions,
    qualityGates,
  });
  const publication = await processPublicationCandidate({
    candidateId: candidate.id,
    gates: gateReport.gates,
    publish,
    recordAudit,
    enqueueHumanReview,
    now,
  });
  return { gateReport, publication };
}
