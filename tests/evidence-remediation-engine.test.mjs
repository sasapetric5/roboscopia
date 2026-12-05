import test from "node:test";
import assert from "node:assert/strict";
import { planEvidenceRetry, planEvidenceRecovery } from "../scripts/evidence-remediation-engine.mjs";

test("schedules bounded exponential retry for transient parser failures", () => {
  const result = planEvidenceRetry({
    jobId: "parol6-extract-001", attemptCount: 1, maxAttempts: 4,
    failureCode: "PARSER_TIMEOUT", failedChecks: ["quoteValidation"], now: 10_000,
  });
  assert.equal(result.decision, "RETRY_SCHEDULED");
  assert.equal(result.nextAttemptAt, 12_000);
  assert.equal(result.retryAllowed, true);
  assert.equal(result.sideEffectsPerformed, false);
  assert.match(result.retryKey, /^[a-f0-9]{32}$/);
});

test("never retries source or value conflicts", () => {
  for (const failureCode of ["SOURCE_CONFLICT", "VALUE_CONFLICT", "AMBIGUOUS_MATCH"]) {
    const result = planEvidenceRetry({ jobId: "parol6-job-002", failureCode, now: 10 });
    assert.equal(result.decision, "ESCALATED");
    assert.equal(result.retryAllowed, false);
  }
});

test("blocks retry for rights and document integrity failures", () => {
  for (const failureCode of ["RIGHTS_SCOPE_DENIED", "DOCUMENT_HASH_MISMATCH"]) {
    const result = planEvidenceRetry({ jobId: "parol6-job-003", failureCode, now: 10 });
    assert.equal(result.decision, "BLOCKED");
    assert.equal(result.retryAllowed, false);
  }
});

test("escalates transient failure after the configured retry budget", () => {
  const result = planEvidenceRetry({
    jobId: "parol6-job-004", attemptCount: 4, maxAttempts: 4,
    failureCode: "PARSER_UNAVAILABLE", now: 10,
  });
  assert.equal(result.decision, "ESCALATED");
  assert.equal(result.reason, "RETRY_LIMIT_EXHAUSTED");
});

test("does not schedule retries for unknown failure classes", () => {
  const result = planEvidenceRetry({
    jobId: "parol6-job-005", failureCode: "UNCLASSIFIED_FAILURE", now: 10,
  });
  assert.equal(result.decision, "NO_RETRY");
});

test("recovers a queued job only when it is not already enqueued", () => {
  const result = planEvidenceRecovery({
    job: { jobId: "parol6-job-006", status: "queued", queueEnqueued: false }, now: 20,
  });
  assert.equal(result.action, "ENQUEUE");
  assert.equal(result.restartAllowed, true);
});

test("resumes an interrupted job only from an explicit safe checkpoint", () => {
  const result = planEvidenceRecovery({
    job: { jobId: "parol6-job-007", status: "running", externalSideEffectStatus: "none" },
    checkpoint: { safeToResume: true, nextStage: "matching" }, now: 30,
  });
  assert.equal(result.action, "RESUME");
  assert.equal(result.resumeFrom, "matching");
});

test("never replays a job with an unknown external side-effect outcome", () => {
  const result = planEvidenceRecovery({
    job: { jobId: "parol6-job-008", status: "running", externalSideEffectStatus: "unknown" },
    checkpoint: { safeToResume: true, nextStage: "matching" }, now: 40,
  });
  assert.equal(result.action, "ESCALATE");
  assert.equal(result.restartAllowed, false);
});
