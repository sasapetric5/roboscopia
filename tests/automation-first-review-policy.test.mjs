import test from "node:test";
import assert from "node:assert/strict";
import { evaluateAutomationFirstPolicy } from "../scripts/automation-first-review-policy.mjs";

test("exact unambiguous match proceeds through automation without human review or approval", () => {
  const result = evaluateAutomationFirstPolicy({ status: "value_match_unverified" });
  assert.equal(result.action, "AUTOMATED_PROCESSING");
  assert.equal(result.humanReviewRequired, false);
  assert.equal(result.catalogMutationAllowed, false);
  assert.equal(result.automaticFactualApproval, false);
  assert.equal(result.publicDisplayAllowed, false);
  assert.equal(result.publicDisplayRequiresExplicitRights, true);
});

test("missing evidence and unknown identity are held for automatic retry, not human review by default", () => {
  for (const status of ["no_matching_evidence", "document_identity_unverified", "source_identity_unverified", "model_identity_unverified", "configuration_identity_unverified"]) {
    const result = evaluateAutomationFirstPolicy({ status });
    assert.equal(result.action, "AUTO_HOLD_RETRY", status);
    assert.equal(result.humanReviewRequired, false, status);
  }
});

test("stale evidence triggers automatic source refresh", () => {
  const result = evaluateAutomationFirstPolicy({ status: "possible_stale_evidence" });
  assert.equal(result.action, "AUTO_REFRESH_SOURCE");
  assert.equal(result.humanReviewRequired, false);
});

test("only unresolved conflicts and ambiguous/non-scalar cases enter exception review", () => {
  for (const status of ["ambiguous_match", "non_scalar_review", "value_mismatch", "unit_mismatch", "model_mismatch", "configuration_mismatch", "source_mismatch", "candidate_review"]) {
    const result = evaluateAutomationFirstPolicy({ status });
    assert.equal(result.action, "EXCEPTION_REVIEW", status);
    assert.equal(result.humanReviewRequired, true, status);
  }
});

test("unknown statuses fail closed without silently requiring human review", () => {
  const result = evaluateAutomationFirstPolicy({ status: "future_unknown_status" });
  assert.equal(result.action, "AUTO_HOLD_RETRY");
  assert.equal(result.humanReviewRequired, false);
  assert.equal(result.publicDisplayAllowed, false);
});
