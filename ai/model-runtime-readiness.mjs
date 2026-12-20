// Fail-closed execution planning for Roboscopia Model Intelligence.
// This module is deterministic: it performs no HTTP requests and never reads secret values.
const TASK_FAMILIES = new Set([
  "source_research", "pdf_locator_extraction", "spec_structuring",
  "conflict_detection", "code_review", "sr_en_technical", "visual_interpretation"
]);

export const DEFAULT_MODEL_RUNTIME_POLICY = Object.freeze({
  runtimeEnabled: false,
  liveInferenceAuthorized: false,
  allowPaidRequests: false,
  spendCeilingUsd: 0,
  requestTimeoutMs: 25_000,
  totalDeadlineMs: 45_000,
  maxAttempts: 2
});

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function validatePolicy(policy) {
  if (!isPlainObject(policy)) throw new TypeError("MODEL_RUNTIME_POLICY_INVALID");
  if (policy.allowPaidRequests !== false || policy.spendCeilingUsd !== 0) {
    throw new Error("MODEL_RUNTIME_ZERO_SPEND_POLICY_REQUIRED");
  }
  if (typeof policy.runtimeEnabled !== "boolean" || typeof policy.liveInferenceAuthorized !== "boolean") {
    throw new Error("MODEL_RUNTIME_AUTHORIZATION_FLAGS_INVALID");
  }
  if (!Number.isInteger(policy.requestTimeoutMs) || policy.requestTimeoutMs < 1_000 || policy.requestTimeoutMs > 120_000 ||
      !Number.isInteger(policy.totalDeadlineMs) || policy.totalDeadlineMs < policy.requestTimeoutMs ||
      policy.totalDeadlineMs > 180_000 || !Number.isInteger(policy.maxAttempts) ||
      policy.maxAttempts < 1 || policy.maxAttempts > 3) {
    throw new Error("MODEL_RUNTIME_LIMITS_INVALID");
  }
}

function benchmarkQualified(summary, modelId, taskFamily) {
  if (!isPlainObject(summary) || summary.taskId !== taskFamily ||
      summary.recommendation !== "winner_supported" || summary.winner !== modelId ||
      !Array.isArray(summary.models)) return false;
  const model = summary.models.find(item => isPlainObject(item) && item.modelId === modelId);
  const minimumCases = Number.isInteger(summary.minimumCases) ? summary.minimumCases : 3;
  return Boolean(model && model.sampleCount >= minimumCases &&
    model.passedCount >= minimumCases && model.qualitySampleCount >= minimumCases &&
    Number.isFinite(model.meanQualityScore) && model.meanQualityScore >= 0 && model.meanQualityScore <= 1);
}

function candidateBlockers(candidate, taskFamily, benchmarkSummary, quotaState, healthState) {
  const blockers = [];
  if (!isPlainObject(candidate)) return ["CANDIDATE_INVALID"];
  for (const key of ["credentialId", "providerId", "modelId", "quotaGroup", "secretBinding"]) {
    if (typeof candidate[key] !== "string" || !candidate[key].trim()) blockers.push("CANDIDATE_" + key.toUpperCase() + "_MISSING");
  }
  if (candidate.ready !== true || candidate.secretConfigured !== true ||
      candidate.modelVerified !== true || candidate.freeUseConfirmed !== true ||
      candidate.freeUseEligible !== true || candidate.paidUseAllowed !== false) {
    blockers.push("PROVIDER_REGISTRY_GATE_NOT_PASSED");
  }
  if (!benchmarkQualified(benchmarkSummary, candidate.modelId, taskFamily)) blockers.push("TASK_BENCHMARK_NOT_QUALIFIED");
  if (!isPlainObject(quotaState) || quotaState.status !== "available" ||
      !Number.isInteger(quotaState.remainingRequests) || quotaState.remainingRequests < 1 ||
      quotaState.billingMode !== "free" || quotaState.spendCeilingUsd !== 0) {
    blockers.push("FREE_QUOTA_NOT_CONFIRMED");
  }
  if (!isPlainObject(healthState) || healthState.status !== "healthy") blockers.push("PROVIDER_NOT_HEALTHY");
  if (candidate.adapterAvailable !== true) blockers.push("PROVIDER_ADAPTER_MISSING");
  return [...new Set(blockers)];
}

/**
 * Builds a dry-run plan only. An execution-ready plan requires explicit runtime
 * enablement, separate live-inference authorization, a qualified task winner,
 * free quota, a healthy provider and an implemented adapter.
 */
export function buildModelRuntimePlan({
  taskFamily,
  candidates = [],
  benchmarkSummary = null,
  quotaByGroup = {},
  healthByCredential = {},
  policy = DEFAULT_MODEL_RUNTIME_POLICY
} = {}) {
  validatePolicy(policy);
  if (!TASK_FAMILIES.has(taskFamily)) throw new Error("MODEL_RUNTIME_TASK_FAMILY_INVALID");
  if (!Array.isArray(candidates) || !isPlainObject(quotaByGroup) || !isPlainObject(healthByCredential)) {
    throw new TypeError("MODEL_RUNTIME_INPUT_INVALID");
  }

  const globalBlockers = [];
  if (!policy.runtimeEnabled) globalBlockers.push("RUNTIME_DISABLED");
  if (!policy.liveInferenceAuthorized) globalBlockers.push("LIVE_INFERENCE_NOT_AUTHORIZED");

  const assessed = candidates.map(candidate => {
    const quota = isPlainObject(candidate) ? quotaByGroup[candidate.quotaGroup] : null;
    const health = isPlainObject(candidate) ? healthByCredential[candidate.credentialId] : null;
    const blockers = candidateBlockers(candidate, taskFamily, benchmarkSummary, quota, health);
    return { candidate, blockers };
  }).sort((a, b) =>
    (Number.isFinite(a.candidate?.priority) ? a.candidate.priority : 10_000) -
    (Number.isFinite(b.candidate?.priority) ? b.candidate.priority : 10_000) ||
    String(a.candidate?.credentialId ?? "").localeCompare(String(b.candidate?.credentialId ?? ""))
  );

  const eligible = assessed.filter(item => item.blockers.length === 0).map(item => ({
    credentialId: item.candidate.credentialId,
    providerId: item.candidate.providerId,
    modelId: item.candidate.modelId,
    quotaGroup: item.candidate.quotaGroup,
    secretBinding: item.candidate.secretBinding,
    priority: item.candidate.priority ?? 10
  }));
  // A fallback must be independent in BOTH provider family and quota group.
  // Separate API keys on one provider/account are not independent capacity.
  const attempts = [];
  const selectedProviderIds = new Set();
  const selectedQuotaGroups = new Set();
  const independenceRejected = [];
  if (globalBlockers.length === 0) {
    for (const candidate of eligible) {
      if (attempts.length >= policy.maxAttempts) break;
      if (selectedProviderIds.has(candidate.providerId) ||
          selectedQuotaGroups.has(candidate.quotaGroup)) {
        independenceRejected.push({
          credentialId: candidate.credentialId,
          blockers: ["FALLBACK_NOT_INDEPENDENT"]
        });
        continue;
      }
      attempts.push(candidate);
      selectedProviderIds.add(candidate.providerId);
      selectedQuotaGroups.add(candidate.quotaGroup);
    }
  }
  const ready = globalBlockers.length === 0 && attempts.length > 0;

  return Object.freeze({
    taskFamily,
    status: ready ? "ready" : "blocked",
    planReady: ready,
    executionAllowed: false,
    mode: "plan_only",
    globalBlockers,
    policy: {
      requestTimeoutMs: policy.requestTimeoutMs,
      totalDeadlineMs: policy.totalDeadlineMs,
      maxAttempts: policy.maxAttempts,
      spendCeilingUsd: 0,
      allowPaidRequests: false
    },
    attempts,
    rejected: [
      ...assessed.filter(item => item.blockers.length).map(item => ({
        credentialId: item.candidate?.credentialId ?? null,
        blockers: item.blockers
      })),
      ...independenceRejected
    ],
    sideEffects: {
      networkRequests: 0,
      credentialsRead: 0,
      credentialsReturned: 0,
      spendAuthorizedUsd: 0,
      catalogMutation: false,
      evidenceApproval: false,
      publication: false
    }
  });
}

/** Normalize transport failures without exposing response bodies or secrets. */
export function classifyModelProviderFailure({ status = null, code = null, retryAfterMs = null } = {}) {
  const normalizedCode = typeof code === "string" ? code.toLowerCase() : "";
  if (status === 402 || ["payment_required", "billing_required", "insufficient_credits"].includes(normalizedCode)) {
    return Object.freeze({ category: "billing_required", retryable: false, disableCredential: true, retryAfterMs: null });
  }
  if (status === 429 || ["rate_limit", "quota_exceeded"].includes(normalizedCode)) {
    const delay = Number.isInteger(retryAfterMs) && retryAfterMs >= 0 ? Math.min(retryAfterMs, 300_000) : null;
    return Object.freeze({ category: "quota_or_rate_limited", retryable: false, disableCredential: false, retryAfterMs: delay });
  }
  if (normalizedCode === "timeout" || normalizedCode === "abort_error") {
    return Object.freeze({ category: "timeout", retryable: true, disableCredential: false, retryAfterMs: null });
  }
  if (status !== null && (!Number.isInteger(status) || status < 100 || status > 599)) {
    throw new Error("MODEL_PROVIDER_FAILURE_STATUS_INVALID");
  }
  return Object.freeze({ category: "provider_error", retryable: status === null || status >= 500, disableCredential: false, retryAfterMs: null });
}
