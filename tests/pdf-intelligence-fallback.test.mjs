import test from "node:test";
import assert from "node:assert/strict";
import { executePdfIntelligenceBatchWithFallback } from "../ai/pdf-intelligence-fallback.mjs";

const batch = {
  batchId: "doc-0042:p1-2",
  documentId: "doc-0042",
  sourceId: "src-0001",
  sha256: "a".repeat(64),
  pages: [{ pageNumber: 1, text: "Payload: 14 kg." }]
};
const plan = (attempts = [
  { credentialId: "gemini-1", providerId: "gemini", modelId: "gemini-flash", quotaGroup: "gemini-account" },
  { credentialId: "mistral-1", providerId: "mistral", modelId: "mistral-small", quotaGroup: "mistral-account" }
]) => ({
  status: "ready", planReady: true, executionAllowed: true, mode: "live_authorized",
  taskFamily: "pdf_locator_extraction", attempts,
  policy: { totalDeadlineMs: 20_000, requestTimeoutMs: 5_000, spendCeilingUsd: 0, allowPaidRequests: false }
});
const authorization = {
  liveExecutionAuthorized: true, taskFamilyApproved: true,
  spendCeilingUsd: 0, allowPaidRequests: false
};
const reservation = () => ({
  reserved: true, billingMode: "free", spendCeilingUsd: 0, remainingRequests: 2,
  authorization: {
    credentialReady: true, freeUseConfirmed: true,
    modelBenchmarkPassed: true, requestBudgetRemaining: true
  }
});
const success = {
  status: "candidates_ready_for_review",
  candidates: [{ candidateId: "c1", status: "candidate_for_review", verificationStatus: "unverified" }],
  candidateCount: 1, factualVerification: false, catalogMutation: false, publication: false
};

test("falls back from a transient primary failure to an independent provider", async () => {
  const calls = [], reservations = [], audits = [];
  const result = await executePdfIntelligenceBatchWithFallback({
    batch, runtimePlan: plan(), authorization,
    reserveQuota: async input => { reservations.push(input); return reservation(); },
    resolveSecret: async () => "synthetic-secret-value",
    executeBatch: async input => {
      calls.push(input.credentialId);
      return calls.length === 1
        ? { status: "provider_request_blocked", category: "timeout", retryable: true }
        : success;
    },
    recordAttempt: async item => audits.push(item)
  });
  assert.deepEqual(calls, ["gemini-1", "mistral-1"]);
  assert.equal(reservations.length, 2);
  assert.equal(audits.length, 2);
  assert.equal(audits[0].attemptId, batch.batchId + ":1");
  assert.equal(audits[0].documentSha256, batch.sha256);
  assert.equal(Number.isSafeInteger(audits[0].recordedAt), true);
  assert.equal(result.status, "candidates_ready_for_review");
  assert.equal(result.selectedCredentialId, "mistral-1");
  assert.equal(result.candidates[0].verificationStatus, "unverified");
  assert.equal(result.publication, false);
});

test("plan-only runtime cannot reserve quota, read secrets or execute", async () => {
  let reservations = 0, secretReads = 0, calls = 0;
  await assert.rejects(executePdfIntelligenceBatchWithFallback({
    batch, runtimePlan: { ...plan(), executionAllowed: false, mode: "plan_only" },
    authorization,
    reserveQuota: async () => { reservations++; return reservation(); },
    resolveSecret: async () => { secretReads++; return "synthetic-secret-value"; },
    executeBatch: async () => { calls++; return success; }
  }), /RUNTIME_PLAN_NOT_EXECUTABLE/);
  assert.equal(reservations, 0);
  assert.equal(secretReads, 0);
  assert.equal(calls, 0);
});

test("same provider family or quota group is rejected before any reservation", async () => {
  for (const attempts of [
    [
      { credentialId: "nvidia-1", providerId: "nvidia", modelId: "model-a", quotaGroup: "nvidia-a" },
      { credentialId: "kimi-1", providerId: "nvidia", modelId: "model-b", quotaGroup: "nvidia-b" }
    ],
    [
      { credentialId: "gemini-1", providerId: "gemini", modelId: "model-a", quotaGroup: "shared" },
      { credentialId: "mistral-1", providerId: "mistral", modelId: "model-b", quotaGroup: "shared" }
    ]
  ]) {
    let reservations = 0;
    await assert.rejects(executePdfIntelligenceBatchWithFallback({
      batch, runtimePlan: plan(attempts), authorization,
      reserveQuota: async () => { reservations++; return reservation(); },
      resolveSecret: async () => "synthetic-secret-value",
      executeBatch: async () => success
    }), /ATTEMPTS_NOT_INDEPENDENT/);
    assert.equal(reservations, 0);
  }
});

test("billing-required response stops fallback immediately", async () => {
  let calls = 0;
  const result = await executePdfIntelligenceBatchWithFallback({
    batch, runtimePlan: plan(), authorization,
    reserveQuota: async () => reservation(),
    resolveSecret: async () => "synthetic-secret-value",
    executeBatch: async () => {
      calls++;
      return { status: "provider_request_blocked", category: "billing_required",
        credentialMustPause: true, retryable: false };
    },
    recordAttempt: async () => {}
  });
  assert.equal(calls, 1);
  assert.equal(result.category, "billing_required");
  assert.equal(result.candidates.length, 0);
});

test("invalid model output is not hidden by trying another provider", async () => {
  let calls = 0;
  const result = await executePdfIntelligenceBatchWithFallback({
    batch, runtimePlan: plan(), authorization,
    reserveQuota: async () => reservation(),
    resolveSecret: async () => "synthetic-secret-value",
    executeBatch: async () => {
      calls++;
      throw new Error("PDF_INTELLIGENCE_LOCATOR_QUOTE_NOT_IN_SOURCE");
    },
    recordAttempt: async () => {}
  });
  assert.equal(calls, 1);
  assert.equal(result.status, "intelligence_validation_failed");
  assert.equal(result.category, "PDF_INTELLIGENCE_OUTPUT_INVALID");
});

test("quota exhaustion may move only to the next independent candidate", async () => {
  const calls = [];
  const result = await executePdfIntelligenceBatchWithFallback({
    batch, runtimePlan: plan(), authorization,
    reserveQuota: async ({ credentialId }) => credentialId === "gemini-1"
      ? { reserved: false, category: "quota_exhausted" } : reservation(),
    resolveSecret: async () => "synthetic-secret-value",
    executeBatch: async input => { calls.push(input.credentialId); return success; },
    recordAttempt: async () => {}
  });
  assert.deepEqual(calls, ["mistral-1"]);
  assert.equal(result.status, "candidates_ready_for_review");
  assert.equal(result.attempts[0].status, "quota_reservation_blocked");
});

test("missing atomic quota adapter or authorization fails closed", async () => {
  await assert.rejects(executePdfIntelligenceBatchWithFallback({
    batch, runtimePlan: plan(), authorization,
    resolveSecret: async () => "synthetic-secret-value",
    executeBatch: async () => success
  }), /DEPENDENCY_REQUIRED/);
  await assert.rejects(executePdfIntelligenceBatchWithFallback({
    batch, runtimePlan: plan(), authorization: { ...authorization, liveExecutionAuthorized: false },
    reserveQuota: async () => reservation(),
    resolveSecret: async () => "synthetic-secret-value",
    executeBatch: async () => success
  }), /EXECUTION_NOT_AUTHORIZED/);
});

test("attempt ledger persistence failure stops fallback before another provider is called", async () => {
  let calls = 0, auditWrites = 0;
  await assert.rejects(executePdfIntelligenceBatchWithFallback({
    batch, runtimePlan: plan(), authorization,
    reserveQuota: async () => reservation(),
    resolveSecret: async () => "synthetic-secret-value",
    executeBatch: async () => {
      calls++;
      return { status: "provider_request_blocked", category: "timeout", retryable: true };
    },
    recordAttempt: async () => {
      auditWrites++;
      throw new Error("LEDGER_UNAVAILABLE");
    }
  }), /LEDGER_UNAVAILABLE/);
  assert.equal(calls, 1);
  assert.equal(auditWrites, 1);
});
