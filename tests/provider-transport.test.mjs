import test from "node:test";
import assert from "node:assert/strict";
import { buildProviderRequest } from "../ai/provider-adapters.mjs";
import { executeProviderRequest } from "../ai/provider-transport.mjs";

const messages = [{ role: "user", content: "Extract the payload." }];
const auth = {
  liveExecutionAuthorized: true,
  credentialReady: true,
  freeUseConfirmed: true,
  taskFamilyApproved: true,
  modelBenchmarkPassed: true,
  spendCeilingUsd: 0,
  requestBudgetRemaining: true,
  openRouterFreeRouteConfirmed: true
};
const request = (credentialId = "mistral-1", modelId = "mistral-small-latest") =>
  buildProviderRequest({ credentialId, modelId, messages });
const response = (status, payload, headers = {}) => new Response(
  typeof payload === "string" ? payload : JSON.stringify(payload),
  { status, headers: { "content-type": "application/json", ...headers } }
);

test("transport refuses execution before secret resolution unless every gate passes", async () => {
  let secretReads = 0, calls = 0;
  await assert.rejects(executeProviderRequest({
    request: request(), authorization: {}, resolveSecret: async () => { secretReads++; return "test-secret-123"; },
    fetchImpl: async () => { calls++; return response(200, {}); }
  }), /EXECUTION_NOT_AUTHORIZED/);
  assert.equal(secretReads, 0);
  assert.equal(calls, 0);
});

test("OpenRouter requires explicit free-route confirmation", async () => {
  await assert.rejects(executeProviderRequest({
    request: request("openrouter-1", "openrouter/free"),
    authorization: { ...auth, openRouterFreeRouteConfirmed: false },
    resolveSecret: async () => "test-secret-123",
    fetchImpl: async () => response(200, {})
  }), /OPENROUTER_FREE_ROUTE_NOT_CONFIRMED/);
});

test("one OpenAI-compatible request injects secret only at transport boundary", async () => {
  let seen;
  const result = await executeProviderRequest({
    request: request(), authorization: auth,
    resolveSecret: async binding => {
      assert.equal(binding, "ROBO_MISTRAL_API_KEY");
      return "test-secret-123";
    },
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return response(200, { choices: [{ message: { content: "Candidate: 12 kg" }, finish_reason: "stop" }] });
    }
  });
  assert.equal(seen.init.headers.authorization, "Bearer test-secret-123");
  assert.equal(seen.init.redirect, "manual");
  assert.equal(seen.init.method, "POST");
  assert.equal(result.ok, true);
  assert.equal(result.text, "Candidate: 12 kg");
  assert.equal(result.networkRequestsPerformed, 1);
});

test("Gemini uses its native key header and fixed endpoint", async () => {
  let seen;
  const result = await executeProviderRequest({
    request: request("gemini-1", "gemini-2.5-flash"), authorization: auth,
    resolveSecret: async () => "gemini-secret-123",
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return response(200, { candidates: [{ content: { parts: [{ text: "12 kg" }] }, finishReason: "STOP" }] });
    }
  });
  assert.match(seen.url, /models\/gemini-2\.5-flash:generateContent$/);
  assert.equal(seen.init.headers["x-goog-api-key"], "gemini-secret-123");
  assert.equal(result.text, "12 kg");
});

test("redirects are blocked and never followed", async () => {
  let calls = 0;
  const result = await executeProviderRequest({
    request: request(), authorization: auth, resolveSecret: async () => "test-secret-123",
    fetchImpl: async () => { calls++; return response(302, "", { location: "https://attacker.example/" }); }
  });
  assert.equal(calls, 1);
  assert.equal(result.category, "redirect_blocked");
});

test("HTTP 402 is terminal and pauses the credential without exposing body", async () => {
  const result = await executeProviderRequest({
    request: request(), authorization: auth, resolveSecret: async () => "test-secret-123",
    fetchImpl: async () => response(402, { error: { message: "private provider details" } })
  });
  assert.equal(result.category, "billing_required");
  assert.equal(result.credentialMustPause, true);
  assert.equal(JSON.stringify(result).includes("private provider details"), false);
});

test("429 is not retried and Retry-After is bounded", async () => {
  let calls = 0;
  const result = await executeProviderRequest({
    request: request(), authorization: auth, resolveSecret: async () => "test-secret-123",
    fetchImpl: async () => { calls++; return response(429, {}, { "retry-after": "900" }); }
  });
  assert.equal(calls, 1);
  assert.equal(result.category, "rate_limited");
  assert.equal(result.retryable, false);
  assert.ok(result.retryAfterMs <= 300000);
});

test("oversized response is rejected while streaming", async () => {
  const big = "x".repeat(300000);
  await assert.rejects(executeProviderRequest({
    request: request(), authorization: auth, resolveSecret: async () => "test-secret-123",
    fetchImpl: async () => response(200, big)
  }), /PROVIDER_RESPONSE_TOO_LARGE/);
});

test("registered endpoint and credential binding cannot be overridden", async () => {
  const altered = { ...request(), endpoint: "https://attacker.example/" };
  let calls = 0, secretReads = 0;
  await assert.rejects(executeProviderRequest({
    request: altered, authorization: auth,
    resolveSecret: async () => { secretReads++; return "test-secret-123"; },
    fetchImpl: async () => { calls++; return response(200, {}); }
  }), /REQUEST_NOT_REGISTERED/);
  assert.equal(secretReads, 0);
  assert.equal(calls, 0);
});

test("invalid time and response bounds fail before secret resolution", async () => {
  let secretReads = 0;
  await assert.rejects(executeProviderRequest({
    request: request(), authorization: auth, timeoutMs: 100000,
    resolveSecret: async () => { secretReads++; return "test-secret-123"; },
    fetchImpl: async () => response(200, {})
  }), /LIMIT_INVALID/);
  assert.equal(secretReads, 0);
});
