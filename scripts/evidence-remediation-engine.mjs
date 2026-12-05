import { createHash } from "node:crypto";

const RETRYABLE_FAILURES = new Set([
  "PARSER_TIMEOUT",
  "PARSER_UNAVAILABLE",
  "SOURCE_FETCH_TIMEOUT",
  "TEMPORARY_STORAGE_ERROR",
  "TEMPORARY_RATE_LIMIT",
  "TRANSIENT_WORKER_FAILURE",
]);
const ESCALATION_FAILURES = new Set([
  "SOURCE_CONFLICT",
  "VALUE_CONFLICT",
  "AMBIGUOUS_MATCH",
  "AMBIGUOUS_QUALIFIER",
  "QUOTE_MISMATCH",
  "UNIT_MISMATCH",
]);
const BLOCKING_FAILURES = new Set([
  "RIGHTS_SCOPE_DENIED",
  "PROCESSING_NOT_PERMITTED",
  "DOCUMENT_HASH_MISMATCH",
  "SOURCE_IDENTITY_MISMATCH",
]);

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
const validJobId = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9._:-]{2,119}$/i.test(value);
const validFailureCode = (value) => typeof value === "string" && /^[A-Z][A-Z0-9_]{1,79}$/.test(value);

/**
 * Bounded retry planner for transient evidence-processing failures.
 * Semantic conflicts, rights denials and integrity failures are never retried.
 * This module plans work only; a queue/worker must persist and execute the plan.
 */
export function planEvidenceRetry({
  jobId,
  attemptCount = 0,
  maxAttempts = 4,
  failureCode,
  failedChecks = [],
  now = Date.now(),
  baseDelayMs = 1000,
  maxDelayMs = 60_000,
} = {}) {
  if (!validJobId(jobId) || !validFailureCode(failureCode) ||
      !Number.isSafeInteger(attemptCount) || attemptCount < 0 ||
      !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10 ||
      !Number.isSafeInteger(now) || now < 0 ||
      !Number.isSafeInteger(baseDelayMs) || baseDelayMs < 1 ||
      !Number.isSafeInteger(maxDelayMs) || maxDelayMs < baseDelayMs ||
      !Array.isArray(failedChecks) ||
      failedChecks.some((item) => typeof item !== "string" || !/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(item))) {
    throw new TypeError("Invalid evidence retry request.");
  }

  let decision;
  let reason;
  let nextAttemptAt = null;
  const nextAttempt = attemptCount + 1;
  if (BLOCKING_FAILURES.has(failureCode)) {
    decision = "BLOCKED";
    reason = "NON_RETRYABLE_POLICY_OR_INTEGRITY_FAILURE";
  } else if (ESCALATION_FAILURES.has(failureCode)) {
    decision = "ESCALATED";
    reason = "SEMANTIC_CONFLICT_REQUIRES_REVIEW";
  } else if (!RETRYABLE_FAILURES.has(failureCode)) {
    decision = "NO_RETRY";
    reason = "FAILURE_NOT_CLASSIFIED_AS_TRANSIENT";
  } else if (attemptCount >= maxAttempts) {
    decision = "ESCALATED";
    reason = "RETRY_LIMIT_EXHAUSTED";
  } else {
    decision = "RETRY_SCHEDULED";
    reason = "TRANSIENT_FAILURE_WITHIN_RETRY_BUDGET";
    const delayMs = Math.min(baseDelayMs * (2 ** attemptCount), maxDelayMs);
    nextAttemptAt = now + delayMs;
  }

  const retryKey = decision === "RETRY_SCHEDULED"
    ? digest({ jobId, nextAttempt, failureCode, failedChecks: [...failedChecks].sort() })
    : null;
  const auditPayload = {
    jobId, attemptCount, maxAttempts, failureCode,
    failedChecks: [...failedChecks].sort(), decision, reason, nextAttemptAt, retryKey,
  };
  return {
    ...auditPayload,
    auditId: digest(auditPayload),
    retryAllowed: decision === "RETRY_SCHEDULED",
    sideEffectsPerformed: false,
  };
}

/**
 * Conservative recovery planner.
 * An interrupted stage can resume only from a declared safe checkpoint.
 * Ambiguous external side effects are quarantined rather than replayed.
 */
export function planEvidenceRecovery({ job, checkpoint = null, now = Date.now() } = {}) {
  if (!job || typeof job !== "object" || Array.isArray(job) ||
      !validJobId(job.jobId) ||
      !["queued", "running", "failed", "completed", "escalated", "blocked"].includes(job.status) ||
      !Number.isSafeInteger(now) || now < 0) {
    throw new TypeError("Invalid evidence recovery request.");
  }

  let action = "NO_ACTION";
  let reason = "JOB_STATE_DOES_NOT_REQUIRE_RECOVERY";
  let resumeFrom = null;
  if (job.status === "queued") {
    if (job.queueEnqueued === true) reason = "QUEUE_DELIVERY_MAY_ALREADY_EXIST";
    else { action = "ENQUEUE"; reason = "QUEUED_JOB_NOT_ENQUEUED"; }
  } else if (job.status === "running") {
    if (job.externalSideEffectStatus === "unknown") {
      action = "ESCALATE";
      reason = "EXTERNAL_SIDE_EFFECT_OUTCOME_UNKNOWN";
    } else if (checkpoint?.safeToResume === true &&
        typeof checkpoint.nextStage === "string" &&
        /^[a-z][a-z0-9_-]{1,63}$/.test(checkpoint.nextStage)) {
      action = "RESUME";
      reason = "SAFE_CHECKPOINT_CONFIRMED";
      resumeFrom = checkpoint.nextStage;
    } else {
      action = "ESCALATE";
      reason = "SAFE_RECOVERY_CHECKPOINT_MISSING";
    }
  } else if (job.status === "failed") {
    action = "PLAN_RETRY";
    reason = "FAILED_JOB_REQUIRES_RETRY_POLICY_EVALUATION";
  }

  const auditPayload = { jobId: job.jobId, status: job.status, action, reason, resumeFrom, evaluatedAt: now };
  return {
    ...auditPayload,
    auditId: digest(auditPayload),
    restartAllowed: action === "ENQUEUE" || action === "RESUME",
    sideEffectsPerformed: false,
  };
}
