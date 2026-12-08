import { buildEvidenceMatchingReport } from "../scripts/evidence-matching-review-engine.mjs";
import { buildEvidenceMatchingReviewQueue } from "../scripts/evidence-matching-review-queue.mjs";

/**
 * Run deterministic evidence matching and convert every comparison into a
 * read-only human-review queue. No network, persistence or catalog writes.
 */
export function runEvidenceMatchingReviewWorkflow({
  db,
  sourceReport,
  extractionReports = [],
  decisions = [],
  now = Date.now(),
} = {}) {
  if (!db || typeof db !== "object" ||
      !sourceReport || typeof sourceReport !== "object" ||
      !Array.isArray(sourceReport.claims) ||
      !Array.isArray(extractionReports) ||
      !Array.isArray(decisions) ||
      !Number.isFinite(now)) {
    throw new TypeError("INVALID_EVIDENCE_MATCHING_REVIEW_WORKFLOW_INPUT");
  }

  const matchingReport = buildEvidenceMatchingReport(
    db, sourceReport, extractionReports, decisions, now,
  );
  const reviewQueue = buildEvidenceMatchingReviewQueue(matchingReport);

  return {
    workflowVersion: "1.0.0",
    status: reviewQueue.counts.open > 0 ? "review_required" : "review_complete",
    generatedAt: matchingReport.generatedAt,
    counts: {
      claims: matchingReport.counts.claims,
      candidates: matchingReport.counts.candidates,
      comparisons: matchingReport.counts.comparisons,
      openReviewItems: reviewQueue.counts.open,
      resolvedReviewItems: reviewQueue.counts.resolved,
      highPriority: reviewQueue.counts.highPriority,
      mediumPriority: reviewQueue.counts.mediumPriority,
      ignoredDecisions: matchingReport.ignoredDecisionCount,
    },
    matchingReport,
    reviewQueue,
    policy: {
      deterministicMatching: true,
      humanReviewRequired: true,
      automaticApproval: false,
      catalogMutated: false,
      catalogMutationAllowed: false,
      externalNetworkRequests: false,
      persistencePerformed: false,
    },
  };
}
