/**
 * Automation-first evidence handling policy.
 * Processing/matching is never factual approval or publication permission.
 */
const AUTOMATED = new Set(["value_match_unverified"]);
const RETRY = new Set([
  "no_matching_evidence",
  "document_identity_unverified",
  "source_identity_unverified",
  "model_identity_unverified",
  "configuration_identity_unverified",
  "possible_stale_evidence",
]);
const EXCEPTION = new Set([
  "ambiguous_match",
  "non_scalar_review",
  "value_mismatch",
  "unit_mismatch",
  "model_mismatch",
  "configuration_mismatch",
  "source_mismatch",
  "candidate_review",
]);

export function evaluateAutomationFirstPolicy(match = {}) {
  const status = match.status;
  let action = "AUTO_HOLD_RETRY";
  let humanReviewRequired = false;
  let reasonCode = "UNCLASSIFIED_FAIL_CLOSED";

  if (AUTOMATED.has(status)) {
    action = "AUTOMATED_PROCESSING";
    reasonCode = "EXACT_MATCH_READY_FOR_AUTOMATED_PROCESSING";
  } else if (status === "possible_stale_evidence") {
    action = "AUTO_REFRESH_SOURCE";
    reasonCode = "STALE_SOURCE_REQUIRES_REFRESH";
  } else if (RETRY.has(status)) {
    action = "AUTO_HOLD_RETRY";
    reasonCode = status.toUpperCase();
  } else if (EXCEPTION.has(status)) {
    action = "EXCEPTION_REVIEW";
    humanReviewRequired = true;
    reasonCode = status.toUpperCase();
  }

  return {
    policyVersion: "1.0.0",
    action,
    reasonCode,
    humanReviewRequired,
    catalogMutationAllowed: false,
    automaticFactualApproval: false,
    publicDisplayAllowed: false,
    publicDisplayRequiresExplicitRights: true,
  };
}
