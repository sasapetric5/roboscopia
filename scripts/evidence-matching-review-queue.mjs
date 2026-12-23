const PRIORITY_BY_STATUS = {
  model_mismatch: "high",
  configuration_mismatch: "high",
  model_identity_unverified: "high",
  configuration_identity_unverified: "high",
  document_identity_unverified: "high",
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
  autonomously_verified: "low",
};

const REASON_BY_STATUS = {
  model_identity_unverified: "Model identity is missing or conflicts with the registered model.",
  configuration_identity_unverified: "Configuration identity is missing or conflicts with the registered configuration.",
  document_identity_unverified: "Document ID, revision or SHA-256 is missing or does not match the expected document.",
  source_identity_unverified: "Source identity or its authorization evidence could not be verified.",
  source_mismatch: "Evidence source does not match the expected source.",
  model_mismatch: "Evidence refers to a different model.",
  configuration_mismatch: "Evidence refers to a different configuration.",
  value_mismatch: "Extracted value conflicts with the catalog claim.",
  unit_mismatch: "Extracted unit conflicts with the catalog claim.",
  ambiguous_match: "More than one candidate may support this claim.",
  no_matching_evidence: "No matching evidence candidate was found.",
  possible_stale_evidence: "Evidence may be outdated and needs review.",
  value_match_unverified: "Values match, but evidence has not been independently approved.",
  non_scalar_review: "Evidence contains a range, condition or compound value requiring interpretation.",
  candidate_review: "Candidate requires manual review.",
  autonomously_verified: "Exact source-page and package-claim checks passed automatically.",
};
 
function reviewReason(match) {
  if (match.status === "document_identity_unverified") {
    const identity = match.identity ?? {};
    const issues = [];
    if (identity.documentIdMismatch) issues.push("document ID differs from the catalog claim");
    if (identity.documentRevisionMismatch) issues.push("document revision differs from the catalog claim");
    if (identity.documentHashMismatch) issues.push("document SHA-256 differs from the catalog claim");
    const hash = match.evidence?.documentSha256;
    if (identity.expectedDocumentIdentity && (!hash || !/^[a-f0-9]{64}$/i.test(hash))) {
      issues.push("evidence has no valid SHA-256 hash");
    }
    return issues.length
      ? `Document identity check failed: ${issues.join("; ")}.`
      : REASON_BY_STATUS.document_identity_unverified;
  }
  return REASON_BY_STATUS[match.status] ?? "Evidence requires human review.";
}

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
    const autonomousResolution = match.status === "autonomously_verified" &&
      match.reviewRequired === false &&
      match.autonomousVerification?.status === "verified" &&
      match.autonomousVerification?.packageClaimSupported === true &&
      match.autonomousVerification?.automaticApproval === false &&
      match.autonomousVerification?.catalogMutationAllowed === false;
    if ((!autonomousResolution && match.reviewRequired !== true) || match.catalogMutationAllowed !== false) {
      throw new Error(`Matching report item ${match.matchId} violates the automated-resolution or catalog-safety policy.`);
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
      reason: reviewReason(match),
      identityDiagnostics: match.identity ?? null,
      document: match.evidence ? {
        documentId: match.evidence.documentId ?? null,
        revision: match.evidence.documentRevision ?? null,
        sha256: match.evidence.documentSha256 ?? null,
        documentDate: match.evidence.documentDate ?? null,
        evidenceLocator: match.evidence.evidenceLocator ?? null,
      } : null,
      priority: PRIORITY_BY_STATUS[match.status] ?? "high",
      status: reviewed || match.status === "autonomously_verified" ? "resolved" : "open",
      resolution: match.status === "autonomously_verified" ? "automated_evidence_verification" : reviewed ? "human_exception_review" : "pending_exception",
      claim: match.catalog ?? null,
      evidence: match.evidence ?? null,
      humanReview: match.humanReview ?? null,
      reviewRequired: match.reviewRequired,
      catalogMutationAllowed: false,
    };
  });
  const counts = {
    total: items.length,
    open: items.filter((item) => item.status === "open").length,
    resolved: items.filter((item) => item.status === "resolved").length,
    automaticallyResolved: items.filter((item) => item.resolution === "automated_evidence_verification").length,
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
      humanReviewRequired: counts.open > 0,
      humanReviewOnlyForUnresolvedExceptions: true,
      automaticApproval: false,
      catalogMutated: false,
      catalogMutationAllowed: false,
    },
  };
}
