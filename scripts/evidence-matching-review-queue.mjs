const PRIORITY_BY_STATUS = {
  model_mismatch: "high",
  configuration_mismatch: "high",
  model_identity_unverified: "high",
  configuration_identity_unverified: "high",
  source_identity_unverified: "high",
  source_mismatch: "high",
  unit_mismatch: "high",
  value_mismatch: "high",
  ambiguous_match: "high",
  no_matching_evidence: "high",
  non_scalar_review: "medium",
  possible_stale_evidence: "medium",
  value_match_unverified: "medium",
  candidate_review: "medium",
};

function validateReport(report) {
  if (!report || typeof report !== "object" || !Array.isArray(report.matches)) {
    throw new TypeError("A valid Evidence Matching report with a matches array is required.");
  }
  if (report.policy?.automaticApproval !== false || report.policy?.catalogMutated !== false) {
    throw new Error("Matching report must explicitly prohibit automatic approval and catalog mutation.");
  }
  for (const [index, match] of report.matches.entries()) {
    if (!match || typeof match.matchId !== "string" || !match.matchId.trim() ||
        typeof match.claimId !== "string" || !match.claimId.trim() ||
        typeof match.status !== "string" || !match.status.trim()) {
      throw new Error(`Matching report item ${index} has an incomplete identity or status.`);
    }
    if (match.reviewRequired !== true || match.catalogMutationAllowed !== false) {
      throw new Error(`Matching report item ${match.matchId} violates the human-review or catalog-safety policy.`);
    }
    if (match.humanReview !== null && match.humanReview !== undefined) {
      const review = match.humanReview;
      if (!review || typeof review.outcome !== "string" ||
          typeof review.evidenceLocator !== "string" || !review.evidenceLocator.trim() ||
          typeof review.note !== "string" || !review.note.trim() ||
          typeof review.reviewer !== "string" || !review.reviewer.trim() ||
          !Number.isFinite(Date.parse(review.reviewedAt))) {
        throw new Error(`Matching report item ${match.matchId} has an invalid human review record.`);
      }
    }
  }
}

/**
 * Convert deterministic Evidence Matching comparisons into a separate,
 * read-only human-review queue. This adapter never approves evidence or
 * changes catalog data; only an explicit matcher decision closes an item.
 */
export function buildEvidenceMatchingReviewQueue(matchingReport) {
  validateReport(matchingReport);
  const items = matchingReport.matches.map((match) => {
    const reviewed = Boolean(match.humanReview);
    return {
      id: match.matchId,
      matchId: match.matchId,
      claimId: match.claimId,
      candidateId: match.candidateId ?? null,
      field: match.field ?? null,
      matchStatus: match.status,
      priority: PRIORITY_BY_STATUS[match.status] ?? "high",
      status: reviewed ? "resolved" : "open",
      claim: match.catalog ?? null,
      evidence: match.evidence ?? null,
      humanReview: match.humanReview ?? null,
      reviewRequired: true,
      catalogMutationAllowed: false,
    };
  });
  const counts = {
    total: items.length,
    open: items.filter((item) => item.status === "open").length,
    resolved: items.filter((item) => item.status === "resolved").length,
    highPriority: items.filter((item) => item.priority === "high").length,
    mediumPriority: items.filter((item) => item.priority === "medium").length,
  };
  return {
    queueVersion: "1.0.0",
    engineVersion: matchingReport.engineVersion ?? null,
    generatedAt: matchingReport.generatedAt ?? null,
    counts,
    items,
    policy: {
      sourceMatchingReportReadOnly: true,
      humanReviewRequired: true,
      automaticApproval: false,
      catalogMutated: false,
      catalogMutationAllowed: false,
    },
  };
}
