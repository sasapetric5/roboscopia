// Bounded Cloudflare-Workers-compatible provider transport.
// This module is inert until called with every explicit execution authorization.
// It never logs secrets or provider response bodies.
import {
  getProviderAdapterDefinition,
  parseProviderResponse,
  classifyProviderAdapterError
} from "./provider-adapters.mjs";

const MAX_RESPONSE_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 12_000;
const MIN_TIMEOUT_MS = 250;
const MAX_TIMEOUT_MS = 30_000;
const plain = value => value !== null && typeof value === "object" &&
  !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

function assertAuthorization(value, credentialId) {
  if (!plain(value) || value.liveExecutionAuthorized !== true ||
      value.credentialReady !== true || value.freeUseConfirmed !== true ||
      value.taskFamilyApproved !== true || value.modelBenchmarkPassed !== true ||
      value.spendCeilingUsd !== 0 || value.requestBudgetRemaining !== true) {
    throw new Error("PROVIDER_TRANSPORT_EXECUTION_NOT_AUTHORIZED");
  }
  if (credentialId === "openrouter-1" && value.openRouterFreeRouteConfirmed !== true) {
    throw new Error("OPENROUTER_FREE_ROUTE_NOT_CONFIRMED");
  }
}

async function readBoundedBody(response, maxBytes) {
  const declared = response.headers?.get?.("content-length");
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    try { await response.body?.cancel?.(); } catch {}
    throw new Error("PROVIDER_RESPONSE_TOO_LARGE");
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new Error("PROVIDER_RESPONSE_TOO_LARGE");
    }
    return text;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let output = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new Error("PROVIDER_RESPONSE_TOO_LARGE");
      }
      output += decoder.decode(value, { stream: true });
    }
    output += decoder.decode();
    return output;
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}

/**
 * Execute exactly one provider request.
 * No retry, redirect, fallback, credential persistence, or diagnostic body capture.
 * resolveSecret(binding) is invoked only after all authorization gates pass.
 */
export async function executeProviderRequest({
  request,
  authorization,
  resolveSecret,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = MAX_RESPONSE_BYTES
} = {}) {
  if (!plain(request) || typeof request.credentialId !== "string") {
    throw new Error("PROVIDER_TRANSPORT_REQUEST_INVALID");
  }
  const definition = getProviderAdapterDefinition(request.credentialId);
  if (!definition || request.endpoint !== (definition.protocol === "gemini-generate-content"
      ? definition.endpoint + encodeURIComponent(request.modelId ?? "") + ":generateContent"
      : definition.endpoint) ||
      request.auth?.binding !== definition.secretBinding ||
      request.method !== "POST" || request.protocol !== definition.protocol) {
    throw new Error("PROVIDER_TRANSPORT_REQUEST_NOT_REGISTERED");
  }
  const isGemini = definition?.protocol === "gemini-generate-content";
  if (!plain(request.body) || (!isGemini && request.body.model !== request.modelId) ||
      (!isGemini && request.body.stream !== false)) {
    throw new Error("PROVIDER_TRANSPORT_BODY_IDENTITY_INVALID");
  }
  if (request.credentialId === "openrouter-1" &&
      (request.modelId !== "openrouter/free" || request.body.provider?.allow_fallbacks !== false)) {
    throw new Error("OPENROUTER_FREE_ROUTE_ONLY");
  }
  assertAuthorization(authorization, request.credentialId);
  if (typeof resolveSecret !== "function" || typeof fetchImpl !== "function") {
    throw new Error("PROVIDER_TRANSPORT_DEPENDENCY_REQUIRED");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS ||
      !Number.isInteger(maxResponseBytes) || maxResponseBytes < 1 || maxResponseBytes > MAX_RESPONSE_BYTES) {
    throw new Error("PROVIDER_TRANSPORT_LIMIT_INVALID");
  }

  const secret = await resolveSecret(definition.secretBinding);
  if (typeof secret !== "string" || secret.trim().length < 8) {
    throw new Error("PROVIDER_TRANSPORT_SECRET_UNAVAILABLE");
  }

  const headers = { "content-type": "application/json" };
  if (definition.protocol === "gemini-generate-content") headers["x-goog-api-key"] = secret;
  else headers.authorization = "Bearer " + secret;

  const controller = new AbortController();
  let timer;
  let response;
  try {
    timer = setTimeout(() => controller.abort("provider_timeout"), timeoutMs);
    response = await fetchImpl(definition.protocol === "gemini-generate-content"
      ? request.endpoint
      : definition.endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(request.body),
      redirect: "manual",
      signal: controller.signal
    });
    if (response.status >= 300 && response.status < 400) {
      try { await response.body?.cancel?.(); } catch {}
      return Object.freeze({
        ok: false, category: "redirect_blocked", retryable: false,
        credentialMustPause: false, httpStatus: response.status
      });
    }
    const raw = await readBoundedBody(response, maxResponseBytes);
    if (!response.ok) {
      const classified = classifyProviderAdapterError({ status: response.status,
        retryAfterMs: Number(response.headers?.get?.("retry-after")) * 1000 });
      return Object.freeze({
        ok: false, ...classified, httpStatus: response.status,
        retryAfterMs: classified.retryAfterMs
      });
    }
    let payload;
    try { payload = JSON.parse(raw); }
    catch {
      return Object.freeze({ ok: false, category: "invalid_json_response",
        retryable: false, credentialMustPause: false, httpStatus: response.status });
    }
    return Object.freeze({
      ...parseProviderResponse({ credentialId: request.credentialId, payload }),
      httpStatus: response.status,
      networkRequestsPerformed: 1,
      credentialId: request.credentialId
    });
  } catch (error) {
    if (error?.message === "PROVIDER_RESPONSE_TOO_LARGE") throw error;
    const timedOut = controller.signal.aborted;
    return Object.freeze({
      ok: false,
      ...classifyProviderAdapterError({ code: timedOut ? "timeout" : "network_error" }),
      networkRequestsPerformed: 1,
      credentialId: request.credentialId
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    // Do not retain the secret in a returned object or diagnostic.
  }
}
