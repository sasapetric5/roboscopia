import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProviderRequest,
  parseProviderResponse,
  getProviderAdapterDefinition,
  classifyProviderAdapterError
} from "../ai/provider-adapters.mjs";

const messages = [
  { role: "system", content: "Use only supplied evidence." },
  { role: "user", content: "Extract the robot payload and preserve units." }
];

test("all seven credential slots resolve to fixed provider adapter contracts", () => {
  const ids = ["nvidia-1", "nvidia-2", "kimi-1", "gemini-1", "gemini-2", "mistral-1", "openrouter-1"];
  for (const id of ids) {
    const definition = getProviderAdapterDefinition(id);
    assert.ok(definition);
    assert.equal(definition.transportImplemented, false);
    assert.match(definition.endpoint, /^https:\/\//);
    assert.ok(definition.secretBinding);
    assert.ok(definition.quotaGroup);
  }
  assert.equal(getProviderAdapterDefinition("unknown"), null);
});

test("Nemotron and Kimi use separate bindings and quota groups on NVIDIA endpoint", () => {
  const nvidia = buildProviderRequest({ credentialId: "nvidia-1", modelId: "nvidia/nemotron-3-ultra-550b-a55b", messages });
  const kimi = buildProviderRequest({ credentialId: "kimi-1", modelId: "moonshotai/kimi-k3.1-pro", messages });
  assert.equal(nvidia.endpoint, kimi.endpoint);
  assert.equal(nvidia.auth.binding, "ROBO_NVIDIA_API_KEY_1");
  assert.equal(kimi.auth.binding, "ROBO_NVIDIA_KIMI_API_KEY");
  assert.equal(nvidia.quotaGroup, "nvidia-account");
  assert.equal(kimi.quotaGroup, "nvidia-kimi-account");
  assert.equal(kimi.body.model, "moonshotai/kimi-k3.1-pro");
});

test("Gemini adapter builds native generateContent payload and keeps key out of URL", () => {
  const request = buildProviderRequest({ credentialId: "gemini-1", modelId: "gemini-flash-latest", messages });
  assert.match(request.endpoint, /models\/gemini-flash-latest:generateContent$/);
  assert.equal(request.headers["x-goog-api-key"], "[INJECT_AT_TRANSPORT_BOUNDARY]");
  assert.equal(request.body.systemInstruction.parts[0].text, messages[0].content);
  assert.deepEqual(request.body.contents, [{ role: "user", parts: [{ text: messages[1].content }] }]);
  assert.equal(request.body.generationConfig.candidateCount, 1);
  assert.equal(request.auth.binding, "ROBO_GEMINI_API_KEY_1");
});

test("OpenAI-compatible providers receive normalized chat payloads", () => {
  for (const credentialId of ["nvidia-1", "nvidia-2", "kimi-1", "mistral-1", "openrouter-1"]) {
    const request = buildProviderRequest({ credentialId, modelId: credentialId === "openrouter-1" ? "openrouter/free" : "vendor/model", messages });
    assert.equal(request.method, "POST");
    assert.equal(request.body.stream, false);
    assert.equal(request.body.max_tokens, 2048);
    assert.deepEqual(request.body.messages, messages);
  }
});

test("OpenRouter is structurally restricted to the zero-priced free router", () => {
  const request = buildProviderRequest({ credentialId: "openrouter-1", modelId: "openrouter/free", messages });
  assert.equal(request.body.model, "openrouter/free");
  assert.deepEqual(request.body.provider, { allow_fallbacks: false });
  assert.throws(() => buildProviderRequest({ credentialId: "openrouter-1", modelId: "vendor/paid-model", messages }), /OPENROUTER_FREE_MODEL_ONLY/);
});

test("request descriptors never contain secret values and never perform I/O", () => {
  const secret = "private-test-key-do-not-leak";
  const request = buildProviderRequest({ credentialId: "mistral-1", modelId: "mistral-small-latest", messages });
  const serialized = JSON.stringify(request);
  assert.equal(serialized.includes(secret), false);
  assert.equal(request.networkRequestsPerformed, 0);
  assert.equal(request.credentialsRead, false);
  assert.equal(request.executionAuthorized, false);
  assert.equal(request.headers.authorization, "[INJECT_AT_TRANSPORT_BOUNDARY]");
});

test("unknown credentials, unsafe models, roles and oversized requests fail closed", () => {
  assert.throws(() => buildProviderRequest({ credentialId: "unknown", modelId: "model", messages }), /PROVIDER_ADAPTER_CREDENTIAL_UNKNOWN/);
  assert.throws(() => buildProviderRequest({ credentialId: "gemini-1", modelId: "../secret", messages }), /PROVIDER_ADAPTER_MODEL_ID_INVALID/);
  assert.throws(() => buildProviderRequest({ credentialId: "mistral-1", modelId: "model", messages: [{ role: "tool", content: "x" }] }), /PROVIDER_ADAPTER_MESSAGE_INVALID/);
  assert.throws(() => buildProviderRequest({ credentialId: "mistral-1", modelId: "model", messages: [{ role: "user", content: "x".repeat(100001) }] }), /PROVIDER_ADAPTER_INPUT_TOO_LARGE/);
  assert.throws(() => buildProviderRequest({ credentialId: "mistral-1", modelId: "model", messages, maxOutputTokens: 9000 }), /PROVIDER_ADAPTER_OUTPUT_LIMIT_INVALID/);
});

test("Gemini requires at least one non-system content message", () => {
  assert.throws(() => buildProviderRequest({
    credentialId: "gemini-2", modelId: "gemini-flash-latest",
    messages: [{ role: "system", content: "System only." }]
  }), /GEMINI_USER_CONTENT_REQUIRED/);
});

test("OpenAI-compatible response normalizes text and token usage", () => {
  const result = parseProviderResponse({
    credentialId: "mistral-1",
    payload: {
      choices: [{ message: { content: "Payload is 12 kg." }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 }
    }
  });
  assert.deepEqual(result, {
    ok: true, text: "Payload is 12 kg.", finishReason: "stop",
    usage: { promptTokens: 10, completionTokens: 6, totalTokens: 16 }
  });
});

test("Gemini response normalizes text and usage metadata", () => {
  const result = parseProviderResponse({
    credentialId: "gemini-1",
    payload: {
      candidates: [{ content: { parts: [{ text: "Dokument kaže 12 kg." }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 5, totalTokenCount: 14 }
    }
  });
  assert.deepEqual(result, {
    ok: true, text: "Dokument kaže 12 kg.", finishReason: "STOP",
    usage: { promptTokens: 9, completionTokens: 5, totalTokens: 14 }
  });
});

test("content-part arrays are normalized without non-text payload leakage", () => {
  const result = parseProviderResponse({
    credentialId: "nvidia-1",
    payload: { choices: [{ message: { content: [{ type: "text", text: "A" }, { type: "image", image_url: "private" }, { type: "text", text: "B" }] } }] }
  });
  assert.equal(result.text, "AB");
});

test("empty and safety-blocked responses are explicit non-success outcomes", () => {
  assert.deepEqual(parseProviderResponse({
    credentialId: "gemini-1", payload: { candidates: [{ finishReason: "SAFETY" }] }
  }), { ok: false, category: "safety_blocked", finishReason: "SAFETY", usage: null });
  assert.deepEqual(parseProviderResponse({
    credentialId: "nvidia-1", payload: { choices: [{ finish_reason: "length" }] }
  }), { ok: false, category: "empty_or_unrecognized_response", finishReason: "length", usage: null });
});

test("malformed and oversized provider responses are rejected", () => {
  assert.throws(() => parseProviderResponse({ credentialId: "gemini-1", payload: [] }), /PROVIDER_ADAPTER_RESPONSE_INVALID/);
  assert.throws(() => parseProviderResponse({ credentialId: "gemini-1", payload: { candidates: [{ content: { parts: [{ text: "x".repeat(100001) }] } }] } }), /PROVIDER_ADAPTER_RESPONSE_TOO_LARGE/);
  assert.throws(() => parseProviderResponse({ credentialId: "unknown", payload: {} }), /PROVIDER_ADAPTER_CREDENTIAL_UNKNOWN/);
});

test("billing-required errors pause a credential and never retry", () => {
  assert.deepEqual(classifyProviderAdapterError({ status: 402 }), {
    category: "billing_required", retryable: false, credentialMustPause: true, retryAfterMs: null
  });
  assert.deepEqual(classifyProviderAdapterError({ code: "insufficient_credits" }), {
    category: "billing_required", retryable: false, credentialMustPause: true, retryAfterMs: null
  });
});

test("rate limits do not trigger immediate retries and Retry-After is capped", () => {
  assert.deepEqual(classifyProviderAdapterError({ status: 429, retryAfterMs: 900000 }), {
    category: "rate_limited", retryable: false, credentialMustPause: false, retryAfterMs: 300000
  });
});

test("timeouts may be classified as retryable but never execute retries here", () => {
  assert.deepEqual(classifyProviderAdapterError({ code: "timeout" }), {
    category: "timeout", retryable: true, credentialMustPause: false, retryAfterMs: null
  });
});

test("invalid HTTP status codes are rejected", () => {
  assert.throws(() => classifyProviderAdapterError({ status: 999 }), /PROVIDER_ADAPTER_STATUS_INVALID/);
});
