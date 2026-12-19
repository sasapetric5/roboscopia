import test from "node:test";
import assert from "node:assert/strict";
import { createAutomatedQaCodeReviewGate } from "../agents/automated-qa-code-review.mjs";

const gate = createAutomatedQaCodeReviewGate();
const requiredChecks = ["unit-tests", "security-audit", "catalog-validation", "media-rights"];
const passingChecks = () => requiredChecks.map(name => ({ name, status: "completed", conclusion: "success" }));
const finding = (severity = "info", category = "maintainability") => ({
  code: "REVIEW_NOTE", severity, category, message: "Structured review finding"
});
const evaluate = (overrides = {}) => gate.evaluate({
  changeId: "pr-42", requiredChecks, checks: passingChecks(), findings: [], ...overrides
});

test("passes only when every required CI check succeeds and no blockers exist", () => {
  const result = evaluate();
  assert.equal(result.ok, true);
  assert.equal(result.status, "PASSED");
  assert.equal(result.checks.successful, 4);
  assert.equal(result.policy.merge, false);
  assert.equal(result.policy.publication, false);
});

test("blocks while any required check is queued or running", () => {
  const checks = passingChecks();
  checks[1] = { name: "security-audit", status: "in_progress" };
  const result = evaluate({ checks });
  assert.equal(result.ok, false);
  assert.equal(result.code, "REQUIRED_CHECKS_PENDING");
});

test("blocks missing, failed, cancelled, or skipped required checks", () => {
  assert.equal(evaluate({ checks: passingChecks().slice(1) }).code, "REQUIRED_CHECKS_MISSING");
  for (const conclusion of ["failure", "cancelled", "timed_out", "neutral", "skipped", "action_required"]) {
    const checks = passingChecks();
    checks[0] = { name: "unit-tests", status: "completed", conclusion };
    assert.equal(evaluate({ checks }).code, "REQUIRED_CHECKS_NOT_SUCCESSFUL");
  }
});

test("blocks critical and blocker findings but reports warnings without silently hiding them", () => {
  const blocked = evaluate({ findings: [finding("critical", "security")] });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, "BLOCKED");
  const warned = evaluate({ findings: [finding("warning", "test_coverage")] });
  assert.equal(warned.ok, true);
  assert.equal(warned.status, "PASSED_WITH_WARNINGS");
  assert.equal(warned.findings.counts.warning, 1);
});

test("rejects malformed and duplicate check evidence", () => {
  const duplicate = [...passingChecks(), passingChecks()[0]];
  assert.equal(evaluate({ checks: duplicate }).code, "DUPLICATE_CHECK_EVIDENCE");
  assert.equal(evaluate({ checks: [{ name: "unit-tests", status: "unknown" }] }).code, "INVALID_CHECK_EVIDENCE");
  assert.equal(evaluate({ findings: [{ ...finding(), severity: "maybe" }] }).code, "INVALID_REVIEW_FINDING");
});

test("blocks attempts to use QA review to bypass catalog, rights, publication, or release controls", () => {
  for (const key of ["catalogMutation", "rightsDecision", "publication", "merge", "deployment"]) {
    assert.equal(evaluate({ policy: { [key]: true } }).code, "POLICY_ESCALATION");
  }
});

test("rejects unsafe identifiers and incomplete input", () => {
  assert.equal(evaluate({ changeId: "../main" }).code, "INVALID_REVIEW_INPUT");
  assert.equal(gate.evaluate({}).code, "INVALID_REVIEW_INPUT");
});
