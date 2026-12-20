import test from "node:test";
import assert from "node:assert/strict";
import { buildModelRuntimePlan, classifyModelProviderFailure, DEFAULT_MODEL_RUNTIME_POLICY } from "../ai/model-runtime-readiness.mjs";

const winner = { taskId: "source_research", recommendation: "winner_supported", winner: "provider/model-a", minimumCases: 3,
  models: [{ modelId: "provider/model-a", sampleCount: 3, passedCount: 3, qualitySampleCount: 3, meanQualityScore: 0.95 }] };
function candidate(overrides = {}) {
  return { credentialId: "gemini-1", providerId: "gemini", modelId: "provider/model-a", quotaGroup: "gemini-account",
    secretBinding: "ROBO_GEMINI_API_KEY_1", priority: 10, ready: true, secretConfigured: true, modelVerified: true,
    freeUseConfirmed: true, freeUseEligible: true, paidUseAllowed: false, adapterAvailable: true, ...overrides };
}
function enabledPolicy(overrides = {}) {
  return { ...DEFAULT_MODEL_RUNTIME_POLICY, runtimeEnabled: true, liveInferenceAuthorized: true, ...overrides };
}
function readyInputs(overrides = {}) {
  return { taskFamily: "source_research", candidates: [candidate()], benchmarkSummary: winner,
    quotaByGroup: { "gemini-account": { status: "available", remainingRequests: 10, billingMode: "free", spendCeilingUsd: 0 } },
    healthByCredential: { "gemini-1": { status: "healthy" } }, policy: enabledPolicy(), ...overrides };
}

test("runtime remains disabled and unauthorised by default", () => {
  const plan = buildModelRuntimePlan(readyInputs({ policy: DEFAULT_MODEL_RUNTIME_POLICY }));
  assert.equal(plan.status, "blocked");
  assert.equal(plan.executionAllowed, false);
  assert.deepEqual(plan.globalBlockers, ["RUNTIME_DISABLED", "LIVE_INFERENCE_NOT_AUTHORIZED"]);
  assert.equal(plan.sideEffects.networkRequests, 0);
});
test("execution plan requires explicit independent authorisation and all gates", () => {
  const plan = buildModelRuntimePlan(readyInputs());
  assert.equal(plan.status, "ready");
  assert.equal(plan.planReady, true);
  assert.equal(plan.executionAllowed, false);
  assert.equal(plan.mode, "plan_only");
  assert.equal(plan.attempts.length, 1);
  assert.equal(plan.policy.spendCeilingUsd, 0);
  assert.equal(plan.policy.allowPaidRequests, false);
  assert.equal(plan.sideEffects.networkRequests, 0);
  assert.equal(plan.sideEffects.credentialsRead, 0);
});
test("candidate without implemented adapter is blocked", () => {
  const plan = buildModelRuntimePlan(readyInputs({ candidates: [candidate({ adapterAvailable: false })] }));
  assert.equal(plan.status, "blocked");
  assert.ok(plan.rejected[0].blockers.includes("PROVIDER_ADAPTER_MISSING"));
});
test("candidate without task-specific qualified winner is blocked", () => {
  const plan = buildModelRuntimePlan(readyInputs({ benchmarkSummary: { ...winner, recommendation: "no_winner", winner: null } }));
  assert.ok(plan.rejected[0].blockers.includes("TASK_BENCHMARK_NOT_QUALIFIED"));
});
test("insufficient or failed benchmark samples cannot qualify a model", () => {
  const weak = { ...winner, models: [{ ...winner.models[0], passedCount: 2 }] };
  const plan = buildModelRuntimePlan(readyInputs({ benchmarkSummary: weak }));
  assert.ok(plan.rejected[0].blockers.includes("TASK_BENCHMARK_NOT_QUALIFIED"));
});
test("unknown quota, exhausted quota and non-free quota all fail closed", () => {
  for (const quota of [undefined,
    { status: "available", remainingRequests: 0, billingMode: "free", spendCeilingUsd: 0 },
    { status: "available", remainingRequests: 10, billingMode: "paid", spendCeilingUsd: 0 },
    { status: "available", remainingRequests: 10, billingMode: "free", spendCeilingUsd: 1 }]) {
    const plan = buildModelRuntimePlan(readyInputs({ quotaByGroup: quota ? { "gemini-account": quota } : {} }));
    assert.ok(plan.rejected[0].blockers.includes("FREE_QUOTA_NOT_CONFIRMED"));
  }
});
test("unhealthy or unknown provider health blocks candidate", () => {
  const plan = buildModelRuntimePlan(readyInputs({ healthByCredential: { "gemini-1": { status: "cooldown" } } }));
  assert.ok(plan.rejected[0].blockers.includes("PROVIDER_NOT_HEALTHY"));
});
test("paid activation cannot be smuggled through candidate metadata", () => {
  const plan = buildModelRuntimePlan(readyInputs({ candidates: [candidate({ paidUseAllowed: true })] }));
  assert.ok(plan.rejected[0].blockers.includes("PROVIDER_REGISTRY_GATE_NOT_PASSED"));
});
test("candidate order is deterministic and bounded by maxAttempts", () => {
  const second = candidate({ credentialId: "nvidia-1", providerId: "nvidia", quotaGroup: "nvidia-account",
    secretBinding: "ROBO_NVIDIA_API_KEY_1", priority: 20 });
  const plan = buildModelRuntimePlan(readyInputs({
    candidates: [second, candidate()],
    quotaByGroup: {
      "gemini-account": { status: "available", remainingRequests: 10, billingMode: "free", spendCeilingUsd: 0 },
      "nvidia-account": { status: "available", remainingRequests: 10, billingMode: "free", spendCeilingUsd: 0 }
    },
    healthByCredential: { "gemini-1": { status: "healthy" }, "nvidia-1": { status: "healthy" } },
    policy: enabledPolicy({ maxAttempts: 1 })
  }));
  assert.deepEqual(plan.attempts.map(item => item.credentialId), ["gemini-1"]);
});
test("invalid paid-spend or unsafe retry policy is rejected", () => {
  assert.throws(() => buildModelRuntimePlan(readyInputs({ policy: enabledPolicy({ spendCeilingUsd: 0.01 }) })), /MODEL_RUNTIME_ZERO_SPEND_POLICY_REQUIRED/);
  assert.throws(() => buildModelRuntimePlan(readyInputs({ policy: enabledPolicy({ maxAttempts: 9 }) })), /MODEL_RUNTIME_LIMITS_INVALID/);
});
test("HTTP 402 is terminal for that credential and never requests a paid retry", () => {
  assert.deepEqual(classifyModelProviderFailure({ status: 402 }), {
    category: "billing_required", retryable: false, disableCredential: true, retryAfterMs: null
  });
});
test("rate limits are not retried immediately and Retry-After is capped", () => {
  assert.deepEqual(classifyModelProviderFailure({ status: 429, retryAfterMs: 900000 }), {
    category: "quota_or_rate_limited", retryable: false, disableCredential: false, retryAfterMs: 300000
  });
});
test("timeouts may use a separately qualified free fallback", () => {
  assert.deepEqual(classifyModelProviderFailure({ code: "timeout" }), {
    category: "timeout", retryable: true, disableCredential: false, retryAfterMs: null
  });
});
test("invalid task family and invalid status code are rejected", () => {
  assert.throws(() => buildModelRuntimePlan(readyInputs({ taskFamily: "unknown_task" })), /MODEL_RUNTIME_TASK_FAMILY_INVALID/);
  assert.throws(() => classifyModelProviderFailure({ status: 999 }), /MODEL_PROVIDER_FAILURE_STATUS_INVALID/);
});

test("fallback requires a different provider family and a different quota group", () => {
  const sameProvider = candidate({ credentialId: "nvidia-1", providerId: "nvidia", quotaGroup: "nvidia-kimi-account",
    modelId: "provider/model-a", secretBinding: "ROBO_NVIDIA_API_KEY_1", priority: 20 });
  const sameQuota = candidate({ credentialId: "mistral-1", providerId: "mistral", quotaGroup: "gemini-account",
    modelId: "provider/model-a", secretBinding: "ROBO_MISTRAL_API_KEY", priority: 30 });
  const independent = candidate({ credentialId: "mistral-2", providerId: "mistral-alt", quotaGroup: "mistral-account",
    modelId: "provider/model-a", secretBinding: "ROBO_MISTRAL_API_KEY_ALT", priority: 40 });
  const plan = buildModelRuntimePlan(readyInputs({
    candidates: [candidate(), sameProvider, sameQuota, independent],
    quotaByGroup: {
      "gemini-account": { status: "available", remainingRequests: 10, billingMode: "free", spendCeilingUsd: 0 },
      "nvidia-kimi-account": { status: "available", remainingRequests: 10, billingMode: "free", spendCeilingUsd: 0 },
      "mistral-account": { status: "available", remainingRequests: 10, billingMode: "free", spendCeilingUsd: 0 }
    },
    healthByCredential: {
      "gemini-1": { status: "healthy" }, "nvidia-1": { status: "healthy" },
      "mistral-1": { status: "healthy" }, "mistral-2": { status: "healthy" }
    },
    policy: enabledPolicy({ maxAttempts: 4 })
  }));
  assert.deepEqual(plan.attempts.map(item => item.credentialId), ["gemini-1", "mistral-2"]);
  assert.equal(plan.rejected.filter(item => item.blockers.includes("FALLBACK_NOT_INDEPENDENT")).length, 2);
});
