// Bounded, fail-closed coordinator for independent PDF-intelligence provider fallback.
// This module does not read secrets, create quota state, or enable runtime execution.
// Live use requires an execution-enabled plan plus an atomic quota authorization adapter.

const plain = value => value !== null && typeof value === "object" &&
  !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

const MAX_ATTEMPTS = 3;
const RETRYABLE_FALLBACK_CATEGORIES = new Set([
  "timeout", "network_error", "provider_error", "rate_limited"
]);

function validatePlan(plan) {
  if (!plain(plan) || plan.status !== "ready" || plan.planReady !== true ||
      plan.executionAllowed !== true || plan.mode !== "live_authorized" ||
      plan.taskFamily !== "pdf_locator_extraction" || !Array.isArray(plan.attempts) ||
      plan.attempts.length < 1 || plan.attempts.length > MAX_ATTEMPTS ||
      !plain(plan.policy) || plan.policy.spendCeilingUsd !== 0 ||
      plan.policy.allowPaidRequests !== false) {
    throw new Error("PDF_FALLBACK_RUNTIME_PLAN_NOT_EXECUTABLE");
  }
  const providers = new Set();
  const quotas = new Set();
  for (const candidate of plan.attempts) {
    if (!plain(candidate) ||
        !["credentialId", "providerId", "modelId", "quotaGroup"].every(
          key => typeof candidate[key] === "string" && candidate[key].trim())) {
      throw new Error("PDF_FALLBACK_CANDIDATE_INVALID");
    }
    if (providers.has(candidate.providerId) || quotas.has(candidate.quotaGroup)) {
      throw new Error("PDF_FALLBACK_ATTEMPTS_NOT_INDEPENDENT");
    }
    providers.add(candidate.providerId);
    quotas.add(candidate.quotaGroup);
  }
}

function validateBaseAuthorization(authorization) {
  if (!plain(authorization) || authorization.liveExecutionAuthorized !== true ||
      authorization.taskFamilyApproved !== true || authorization.spendCeilingUsd !== 0 ||
      authorization.allowPaidRequests !== false) {
    throw new Error("PDF_FALLBACK_EXECUTION_NOT_AUTHORIZED");
  }
}

function compactAttempt(batch, candidate, result, reservation, attemptNumber, recordedAt) {
  return Object.freeze({
    attemptId: batch.batchId + ":" + attemptNumber,
    batchId: batch.batchId,
    documentId: batch.documentId,
    sourceId: batch.sourceId,
    documentSha256: batch.sha256,
    recordedAt,
    attemptNumber,
    credentialId: candidate.credentialId,
    providerId: candidate.providerId,
    quotaGroup: candidate.quotaGroup,
    quotaReserved: reservation.reserved === true,
    remainingRequests: Number.isInteger(reservation.remainingRequests)
      ? reservation.remainingRequests : null,
    status: result?.status ?? "execution_failed",
    category: result?.category ?? null,
    retryable: result?.retryable === true,
    credentialMustPause: result?.credentialMustPause === true
  });
}

/**
 * Attempts one PDF batch on a bounded sequence of independent providers.
 *
 * reserveQuota must atomically reserve one free request in the candidate's quota
 * group and return the per-attempt authorization facts. A failed attempt still
 * consumes its reservation. No provider is retried through another credential
 * in the same provider family or quota group.
 */
export async function executePdfIntelligenceBatchWithFallback({
  batch,
  runtimePlan,
  authorization,
  reserveQuota,
  resolveSecret,
  fetchImpl,
  executeBatch,
  recordAttempt,
  now = () => Date.now()
} = {}) {
  validatePlan(runtimePlan);
  validateBaseAuthorization(authorization);
  if (!plain(batch) || typeof batch.batchId !== "string" ||
      typeof batch.documentId !== "string" || typeof batch.sourceId !== "string" ||
      typeof batch.sha256 !== "string") {
    throw new Error("PDF_FALLBACK_BATCH_INVALID");
  }
  if (typeof reserveQuota !== "function" || typeof resolveSecret !== "function" ||
      typeof executeBatch !== "function" || typeof recordAttempt !== "function" ||
      typeof now !== "function") {
    throw new Error("PDF_FALLBACK_DEPENDENCY_REQUIRED");
  }

  const startedAt = now();
  if (!Number.isFinite(startedAt)) throw new Error("PDF_FALLBACK_CLOCK_INVALID");
  const deadlineMs = runtimePlan.policy.totalDeadlineMs;
  const requestTimeoutMs = runtimePlan.policy.requestTimeoutMs;
  if (!Number.isInteger(deadlineMs) || deadlineMs < 1 ||
      !Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1) {
    throw new Error("PDF_FALLBACK_RUNTIME_LIMIT_INVALID");
  }

  const attempts = [];
  for (let index = 0; index < runtimePlan.attempts.length; index += 1) {
    const candidate = runtimePlan.attempts[index];
    const elapsed = now() - startedAt;
    const remainingMs = deadlineMs - elapsed;
    if (!Number.isFinite(elapsed) || remainingMs <= 0) {
      return Object.freeze({
        status: "runtime_deadline_exceeded",
        category: "total_deadline_exceeded",
        attempts,
        candidates: [],
        documentId: batch.documentId,
        sourceId: batch.sourceId,
        documentSha256: batch.sha256,
        batchId: batch.batchId,
        factualVerification: false,
        catalogMutation: false,
        publication: false
      });
    }

    const idempotencyKey = batch.batchId + ":" + candidate.credentialId;
    let reservation;
    try {
      reservation = await reserveQuota({
        credentialId: candidate.credentialId,
        providerId: candidate.providerId,
        quotaGroup: candidate.quotaGroup,
        idempotencyKey,
        batchId: batch.batchId,
        maximumRequests: 1,
        spendCeilingUsd: 0
      });
    } catch {
      reservation = { reserved: false, category: "quota_reservation_failed" };
    }
    if (!plain(reservation) || reservation.reserved !== true ||
        reservation.billingMode !== "free" || reservation.spendCeilingUsd !== 0 ||
        !Number.isInteger(reservation.remainingRequests) || reservation.remainingRequests < 0 ||
        !plain(reservation.authorization) ||
        reservation.authorization.credentialReady !== true ||
        reservation.authorization.freeUseConfirmed !== true ||
        reservation.authorization.modelBenchmarkPassed !== true ||
        reservation.authorization.requestBudgetRemaining !== true) {
      const result = {
        status: "quota_reservation_blocked",
        category: reservation?.category ?? "FREE_QUOTA_NOT_CONFIRMED",
        retryable: false,
        credentialMustPause: false
      };
      const audit = compactAttempt(batch, candidate, result, plain(reservation) ? reservation : {}, index + 1, now());
      attempts.push(audit);
      await recordAttempt(audit);
      // A quota miss may move to a genuinely independent provider; malformed
      // reservation data is a hard stop because authorization cannot be trusted.
      if (reservation?.reserved === false && reservation?.category === "quota_exhausted") continue;
      return Object.freeze({
        status: "provider_fallback_blocked",
        category: result.category,
        attempts,
        candidates: [],
        documentId: batch.documentId,
        sourceId: batch.sourceId,
        documentSha256: batch.sha256,
        batchId: batch.batchId,
        factualVerification: false,
        catalogMutation: false,
        publication: false
      });
    }

    const remainingAfterReservation = deadlineMs - (now() - startedAt);
    if (!Number.isFinite(remainingAfterReservation) || remainingAfterReservation < 250) {
      const result = { status: "runtime_deadline_exceeded", category: "total_deadline_exceeded" };
      const audit = compactAttempt(batch, candidate, result, reservation, index + 1, now());
      attempts.push(audit);
      await recordAttempt(audit);
      return Object.freeze({
        status: "runtime_deadline_exceeded",
        category: "total_deadline_exceeded",
        attempts,
        candidates: [],
        documentId: batch.documentId,
        sourceId: batch.sourceId,
        documentSha256: batch.sha256,
        batchId: batch.batchId,
        factualVerification: false,
        catalogMutation: false,
        publication: false
      });
    }

    let result;
    try {
      result = await executeBatch({
        credentialId: candidate.credentialId,
        modelId: candidate.modelId,
        batch,
        authorization: {
          ...authorization,
          ...reservation.authorization,
          liveExecutionAuthorized: true,
          taskFamilyApproved: true,
          spendCeilingUsd: 0,
          allowPaidRequests: false
        },
        resolveSecret,
        fetchImpl,
        timeoutMs: Math.max(250, Math.min(requestTimeoutMs, remainingAfterReservation))
      });
    } catch {
      // Parser/claim-validation errors are not provider availability failures.
      // Do not hide a malformed response by silently asking another model.
      result = { status: "intelligence_validation_failed",
        category: "PDF_INTELLIGENCE_OUTPUT_INVALID", retryable: false };
    }

    const audit = compactAttempt(batch, candidate, result, reservation, index + 1, now());
    attempts.push(audit);
    await recordAttempt(audit);

    if (result?.status === "candidates_ready_for_review" || result?.status === "no_claims_found") {
      return Object.freeze({
        ...result,
        attempts,
        selectedCredentialId: candidate.credentialId,
        documentId: batch.documentId,
        sourceId: batch.sourceId,
        documentSha256: batch.sha256,
        batchId: batch.batchId,
        factualVerification: false,
        catalogMutation: false,
        publication: false
      });
    }

    if (result?.credentialMustPause === true || result?.category === "billing_required") {
      return Object.freeze({
        status: "provider_fallback_blocked",
        category: "billing_required",
        attempts,
        candidates: [],
        documentId: batch.documentId,
        sourceId: batch.sourceId,
        documentSha256: batch.sha256,
        batchId: batch.batchId,
        factualVerification: false,
        catalogMutation: false,
        publication: false
      });
    }

    const mayFallback = result?.status === "provider_request_blocked" &&
      (result.retryable === true || RETRYABLE_FALLBACK_CATEGORIES.has(result.category));
    if (!mayFallback) {
      return Object.freeze({
        status: result?.status === "intelligence_validation_failed"
          ? "intelligence_validation_failed" : "provider_fallback_exhausted",
        category: result?.category ?? "PROVIDER_RESPONSE_INVALID",
        attempts,
        candidates: [],
        documentId: batch.documentId,
        sourceId: batch.sourceId,
        documentSha256: batch.sha256,
        batchId: batch.batchId,
        factualVerification: false,
        catalogMutation: false,
        publication: false
      });
    }
  }

  return Object.freeze({
    status: "provider_fallback_exhausted",
    category: "INDEPENDENT_PROVIDER_ATTEMPTS_EXHAUSTED",
    attempts,
    candidates: [],
    documentId: batch.documentId,
    sourceId: batch.sourceId,
    documentSha256: batch.sha256,
    batchId: batch.batchId,
    factualVerification: false,
    catalogMutation: false,
    publication: false
  });
}
