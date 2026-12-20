import test from "node:test";
import assert from "node:assert/strict";
import { createPdfIntelligenceBatches } from "../ai/pdf-intelligence-adapter.mjs";
import { executePdfIntelligenceWithFailover } from "../ai/pdf-intelligence-failover-executor.mjs";

const batch = createPdfIntelligenceBatches({
  documentId: "doc-failover-01",
  sourceId: "src-0001",
  sha256: "a".repeat(64),
  pages: [{ pageNumber: 1, text: "Maximum payload: 14 kg." }]
})[0];

const plan = {
  status: "ready",
  planReady: true,
  policy: { spendCeilingUsd: 0, allowPaidRequests: false },
  attempts: [
    { credentialId: "gemini-1", providerId: "google", modelId: "gemini-test", quotaGroup: "gemini-account" },
    { credentialId: "mistral-1", providerId: "mistral", modelId: "mistral-test", quotaGroup: "mistral-account" }
  ]
};

const authorization = {
  liveExecutionAuthorized: true, credentialReady: true, freeUseConfirmed: true,
  taskFamilyApproved: true, modelBenchmarkPassed: true, spendCeilingUsd: 0,
  requestBudgetRemaining: true
};

test("sequentially fails over to an independent provider and preserves review-only output", async () => {
  const seen = [];
  const result = await executePdfIntelligenceWithFailover({
    plan, batch,
    authorizationForCredential: async id => { seen.push("auth:" + id); return authorization; },
    resolveSecret: async () => "synthetic-secret-123",
    transport: async ({ request }) => {
      seen.push(request.credentialId);
      if (request.credentialId === "gemini-1") {
        return { ok: false, category: "timeout", retryable: true };
      }
      return {
        ok: true,
        text: JSON.stringify({ claims: [{
          subject: "Robot", attribute: "Maximum payload", value: "14", unit: "kg",
          pageNumber: 1, quote: "Maximum payload: 14 kg"
        }] })
      };
    }
  });
  assert.deepEqual(seen, ["auth:gemini-1", "gemini-1", "auth:mistral-1", "mistral-1"]);
  assert.equal(result.failoverStatus, "completed");
  assert.equal(result.fallbackUsed, true);
  assert.equal(result.attemptsUsed, 2);
  assert.equal(result.candidateCount, 1);
  assert.equal(result.candidates[0].verificationStatus, "unverified");
  assert.equal(result.publication, false);
  assert.equal(result.spendCeilingUsd, 0);
});

test("non-retryable invalid response stops without trying another provider", async () => {
  let calls = 0;
  const result = await executePdfIntelligenceWithFailover({
    plan, batch, authorizationForCredential: async () => authorization,
    resolveSecret: async () => "synthetic-secret-123",
    transport: async () => { calls++; return { ok: false, category: "invalid_json_response", retryable: false }; }
  });
  assert.equal(calls, 1);
  assert.equal(result.failoverStatus, "blocked");
  assert.equal(result.attemptsUsed, 1);
  assert.deepEqual(result.candidates, []);
});

test("same provider or quota group cannot enter a failover plan", async () => {
  const invalid = {
    ...plan,
    attempts: [
      plan.attempts[0],
      { ...plan.attempts[1], providerId: "google" }
    ]
  };
  await assert.rejects(executePdfIntelligenceWithFailover({
    plan: invalid, batch, authorizationForCredential: async () => authorization
  }), /NOT_INDEPENDENT/);
});

test("a plan without explicit ready state or zero-spend policy is rejected", async () => {
  await assert.rejects(executePdfIntelligenceWithFailover({
    plan: { ...plan, planReady: false }, batch,
    authorizationForCredential: async () => authorization
  }), /PLAN_NOT_READY/);
  await assert.rejects(executePdfIntelligenceWithFailover({
    plan: { ...plan, policy: { spendCeilingUsd: 1, allowPaidRequests: false } }, batch,
    authorizationForCredential: async () => authorization
  }), /PLAN_NOT_READY/);
});

test("fabricated source quote aborts immediately and does not fail over", async () => {
  let calls = 0;
  await assert.rejects(executePdfIntelligenceWithFailover({
    plan, batch, authorizationForCredential: async () => authorization,
    resolveSecret: async () => "synthetic-secret-123",
    transport: async () => {
      calls++;
      return { ok: true, text: JSON.stringify({ claims: [{
        subject: "Robot", attribute: "Maximum payload", value: "99", unit: "kg",
        pageNumber: 1, quote: "Maximum payload: 99 kg"
      }] }) };
    }
  }), /LOCATOR_QUOTE_NOT_IN_SOURCE/);
  assert.equal(calls, 1);
});
