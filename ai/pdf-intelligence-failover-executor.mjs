// Sequential, fail-closed provider failover for PDF intelligence batches.
// Each attempt must come from the independent-provider runtime plan. This module
// never invents candidates, retries the same provider/quota group, or publishes.
import { executePdfIntelligenceBatch } from "./pdf-intelligence-executor.mjs";

const plain = value => value !== null && typeof value === "object" &&
  !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

const FALLBACK_CATEGORIES = new Set([
  "billing_required", "quota_or_rate_limited", "rate_limited",
  "timeout", "network_error"
]);

function validatePlan(plan) {
  if (!plain(plan) || plan.status !== "ready" || plan.planReady !== true ||
      !Array.isArray(plan.attempts) || plan.attempts.length < 1 ||
      plan.attempts.length > 3 || !plain(plan.policy) ||
      plan.policy.spendCeilingUsd !== 0 || plan.policy.allowPaidRequests !== false) {
    throw new Error("PDF_INTELLIGENCE_FAILOVER_PLAN_NOT_READY");
  }
  const providers = new Set();
  const quotas = new Set();
  for (const attempt of plan.attempts) {
    if (!plain(attempt) || !["credentialId", "providerId", "modelId", "quotaGroup"].every(
      key => typeof attempt[key] === "string" && attempt[key].trim()
    )) throw new Error("PDF_INTELLIGENCE_FAILOVER_ATTEMPT_INVALID");
    if (providers.has(attempt.providerId) || quotas.has(attempt.quotaGroup)) {
      throw new Error("PDF_INTELLIGENCE_FAILOVER_NOT_INDEPENDENT");
    }
    providers.add(attempt.providerId);
    quotas.add(attempt.quotaGroup);
  }
}

function canFailOver(result) {
  return result?.status === "provider_request_blocked" &&
    (result.retryable === true || result.credentialMustPause === true ||
      FALLBACK_CATEGORIES.has(result.category));
}

/**
 * Executes candidates sequentially, using only independently planned providers.
 * authorizationForCredential must return the complete transport authorization
 * for that exact credential; no authorization is inferred from the plan.
 */
export async function executePdfIntelligenceWithFailover({
  plan,
  batch,
  authorizationForCredential,
  resolveSecret,
  fetchImpl = globalThis.fetch,
  transport
} = {}) {
  validatePlan(plan);
  if (!plain(batch) || typeof batch.batchId !== "string" ||
      typeof batch.documentId !== "string" || typeof batch.sourceId !== "string" ||
      typeof batch.sha256 !== "string") {
    throw new Error("PDF_INTELLIGENCE_FAILOVER_BATCH_INVALID");
  }
  if (typeof authorizationForCredential !== "function") {
    throw new Error("PDF_INTELLIGENCE_FAILOVER_AUTHORIZATION_REQUIRED");
  }

  const attempts = [];
  for (let index = 0; index < plan.attempts.length; index += 1) {
    const candidate = plan.attempts[index];
    const authorization = await authorizationForCredential(candidate.credentialId);
    const result = await executePdfIntelligenceBatch({
      credentialId: candidate.credentialId,
      modelId: candidate.modelId,
      batch,
      authorization,
      resolveSecret,
      fetchImpl,
      ...(transport ? { transport } : {})
    });

    attempts.push(Object.freeze({
      credentialId: candidate.credentialId,
      providerId: candidate.providerId,
      quotaGroup: candidate.quotaGroup,
      status: result.status,
      category: result.category ?? null
    }));

    if (result.status !== "provider_request_blocked") {
      return Object.freeze({
        ...result,
        failoverStatus: "completed",
        attempts,
        attemptsUsed: attempts.length,
        fallbackUsed: index > 0,
        spendCeilingUsd: 0,
        factualVerification: false,
        catalogMutation: false,
        publication: false
      });
    }

    if (!canFailOver(result) || index === plan.attempts.length - 1) {
      return Object.freeze({
        ...result,
        failoverStatus: "blocked",
        attempts,
        attemptsUsed: attempts.length,
        fallbackUsed: index > 0,
        candidates: [],
        spendCeilingUsd: 0,
        factualVerification: false,
        catalogMutation: false,
        publication: false
      });
    }
  }

  throw new Error("PDF_INTELLIGENCE_FAILOVER_UNREACHABLE");
}
