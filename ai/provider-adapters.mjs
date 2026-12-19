// Roboscopia provider adapter contracts.
// These adapters build/parse provider payloads only. They do not read secrets,
// perform network I/O, retry, activate providers, or authorize inference.

const DEFINITIONS = Object.freeze({
  "nvidia-1": Object.freeze({
    providerId: "nvidia", protocol: "openai-chat-completions",
    endpoint: "https://integrate.api.nvidia.com/v1/chat/completions",
    secretBinding: "ROBO_NVIDIA_API_KEY_1", quotaGroup: "nvidia-account"
  }),
  "nvidia-2": Object.freeze({
    providerId: "nvidia", protocol: "openai-chat-completions",
    endpoint: "https://integrate.api.nvidia.com/v1/chat/completions",
    secretBinding: "ROBO_NVIDIA_API_KEY_2", quotaGroup: "nvidia-account"
  }),
  "kimi-1": Object.freeze({
    providerId: "nvidia", protocol: "openai-chat-completions",
    endpoint: "https://integrate.api.nvidia.com/v1/chat/completions",
    secretBinding: "ROBO_NVIDIA_KIMI_API_KEY", quotaGroup: "nvidia-kimi-account"
  }),
  "gemini-1": Object.freeze({
    providerId: "gemini", protocol: "gemini-generate-content",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/models/",
    secretBinding: "ROBO_GEMINI_API_KEY_1", quotaGroup: "gemini-account"
  }),
  "gemini-2": Object.freeze({
    providerId: "gemini", protocol: "gemini-generate-content",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/models/",
    secretBinding: "ROBO_GEMINI_API_KEY_2", quotaGroup: "gemini-account"
  }),
  "mistral-1": Object.freeze({
    providerId: "mistral", protocol: "openai-chat-completions",
    endpoint: "https://api.mistral.ai/v1/chat/completions",
    secretBinding: "ROBO_MISTRAL_API_KEY", quotaGroup: "mistral-account"
  }),
  "openrouter-1": Object.freeze({
    providerId: "openrouter", protocol: "openai-chat-completions",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    secretBinding: "ROBO_OPENROUTER_API_KEY", quotaGroup: "openrouter-account"
  })
});

const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
const ROLES = new Set(["system", "user", "assistant"]);
const MAX_MESSAGES = 50;
const MAX_INPUT_CHARS = 100_000;
const MAX_OUTPUT_TOKENS = 8_192;

function plain(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function validateInput(input) {
  if (!plain(input)) throw new TypeError("PROVIDER_ADAPTER_INPUT_INVALID");
  const { credentialId, modelId, messages, maxOutputTokens = 2048 } = input;
  if (typeof credentialId !== "string" || !DEFINITIONS[credentialId]) {
    throw new Error("PROVIDER_ADAPTER_CREDENTIAL_UNKNOWN");
  }
  if (typeof modelId !== "string" || !MODEL_PATTERN.test(modelId)) {
    throw new Error("PROVIDER_ADAPTER_MODEL_ID_INVALID");
  }
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_MESSAGES) {
    throw new Error("PROVIDER_ADAPTER_MESSAGES_INVALID");
  }
  let totalChars = 0;
  for (const message of messages) {
    if (!plain(message) || !ROLES.has(message.role) || typeof message.content !== "string" ||
        !message.content.trim()) throw new Error("PROVIDER_ADAPTER_MESSAGE_INVALID");
    totalChars += message.content.length;
  }
  if (totalChars > MAX_INPUT_CHARS) throw new Error("PROVIDER_ADAPTER_INPUT_TOO_LARGE");
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > MAX_OUTPUT_TOKENS) {
    throw new Error("PROVIDER_ADAPTER_OUTPUT_LIMIT_INVALID");
  }
  if (credentialId === "openrouter-1" && modelId !== "openrouter/free") {
    throw new Error("OPENROUTER_FREE_MODEL_ONLY");
  }
  return { definition: DEFINITIONS[credentialId], credentialId, modelId, messages, maxOutputTokens };
}

function openAiBody(modelId, messages, maxOutputTokens, providerId) {
  const body = {
    model: modelId,
    messages: messages.map(message => ({ role: message.role, content: message.content })),
    max_tokens: maxOutputTokens,
    stream: false
  };
  if (providerId === "openrouter") {
    body.provider = { allow_fallbacks: false };
  }
  return body;
}

function geminiBody(messages, maxOutputTokens) {
  const system = messages.filter(message => message.role === "system").map(message => message.content).join("\n\n");
  const contents = messages.filter(message => message.role !== "system").map(message => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [{ text: message.content }]
  }));
  if (contents.length === 0) throw new Error("GEMINI_USER_CONTENT_REQUIRED");
  const body = {
    contents,
    generationConfig: { maxOutputTokens, candidateCount: 1 }
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  return body;
}

/**
 * Build a provider-specific HTTP request descriptor without credentials.
 * The caller cannot override the fixed HTTPS endpoint or auth binding.
 */
export function buildProviderRequest(input) {
  const { definition, credentialId, modelId, messages, maxOutputTokens } = validateInput(input);
  const gemini = definition.protocol === "gemini-generate-content";
  const endpoint = gemini
    ? definition.endpoint + encodeURIComponent(modelId) + ":generateContent"
    : definition.endpoint;
  return Object.freeze({
    credentialId,
    providerId: definition.providerId,
    protocol: definition.protocol,
    method: "POST",
    endpoint,
    auth: Object.freeze({ scheme: "secret_header", binding: definition.secretBinding }),
    quotaGroup: definition.quotaGroup,
    headers: Object.freeze({
      "content-type": "application/json",
      ...(gemini ? { "x-goog-api-key": "[INJECT_AT_TRANSPORT_BOUNDARY]" } : {
        authorization: "[INJECT_AT_TRANSPORT_BOUNDARY]"
      })
    }),
    body: gemini
      ? geminiBody(messages, maxOutputTokens)
      : openAiBody(modelId, messages, maxOutputTokens, definition.providerId),
    networkRequestsPerformed: 0,
    credentialsRead: false,
    executionAuthorized: false
  });
}

function extractOpenAiText(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const text = content.filter(part => plain(part) && part.type === "text" && typeof part.text === "string")
      .map(part => part.text).join("");
    return text || null;
  }
  return null;
}

function extractGeminiText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const text = parts.filter(part => plain(part) && typeof part.text === "string")
    .map(part => part.text).join("");
  return text || null;
}

function usageFrom(payload, protocol) {
  const usage = protocol === "gemini-generate-content" ? payload?.usageMetadata : payload?.usage;
  if (!plain(usage)) return null;
  const promptTokens = usage.prompt_tokens ?? usage.promptTokenCount;
  const completionTokens = usage.completion_tokens ?? usage.candidatesTokenCount;
  const totalTokens = usage.total_tokens ?? usage.totalTokenCount;
  const valid = value => Number.isInteger(value) && value >= 0 ? value : null;
  return {
    promptTokens: valid(promptTokens),
    completionTokens: valid(completionTokens),
    totalTokens: valid(totalTokens)
  };
}

/** Parse successful JSON payloads into a provider-neutral, secret-free result. */
export function parseProviderResponse({ credentialId, payload } = {}) {
  if (typeof credentialId !== "string" || !DEFINITIONS[credentialId]) {
    throw new Error("PROVIDER_ADAPTER_CREDENTIAL_UNKNOWN");
  }
  if (!plain(payload)) throw new TypeError("PROVIDER_ADAPTER_RESPONSE_INVALID");
  const protocol = DEFINITIONS[credentialId].protocol;
  const text = protocol === "gemini-generate-content" ? extractGeminiText(payload) : extractOpenAiText(payload);
  if (typeof text !== "string" || !text.trim()) {
    const finishReason = payload?.choices?.[0]?.finish_reason ?? payload?.candidates?.[0]?.finishReason ?? null;
    return Object.freeze({
      ok: false,
      category: finishReason === "SAFETY" || finishReason === "content_filter" ? "safety_blocked" : "empty_or_unrecognized_response",
      finishReason: typeof finishReason === "string" ? finishReason : null,
      usage: usageFrom(payload, protocol)
    });
  }
  if (text.length > 100_000) throw new Error("PROVIDER_ADAPTER_RESPONSE_TOO_LARGE");
  const finishReason = payload?.choices?.[0]?.finish_reason ?? payload?.candidates?.[0]?.finishReason ?? null;
  return Object.freeze({
    ok: true,
    text,
    finishReason: typeof finishReason === "string" ? finishReason : null,
    usage: usageFrom(payload, protocol)
  });
}

/** Return the fixed, non-secret adapter definition for a registered credential. */
export function getProviderAdapterDefinition(credentialId) {
  const definition = DEFINITIONS[credentialId];
  if (!definition) return null;
  return Object.freeze({
    credentialId,
    providerId: definition.providerId,
    protocol: definition.protocol,
    endpoint: definition.endpoint,
    secretBinding: definition.secretBinding,
    quotaGroup: definition.quotaGroup,
    transportImplemented: false
  });
}

/** Provider failures are classified without retaining provider response bodies. */
export function classifyProviderAdapterError({ status = null, code = null, retryAfterMs = null } = {}) {
  const normalizedCode = typeof code === "string" ? code.toLowerCase() : "";
  if (status !== null && (!Number.isInteger(status) || status < 100 || status > 599)) {
    throw new Error("PROVIDER_ADAPTER_STATUS_INVALID");
  }
  if (status === 402 || ["payment_required", "billing_required", "insufficient_credits"].includes(normalizedCode)) {
    return Object.freeze({ category: "billing_required", retryable: false, credentialMustPause: true, retryAfterMs: null });
  }
  if (status === 429 || ["rate_limit", "quota_exceeded"].includes(normalizedCode)) {
    return Object.freeze({
      category: "rate_limited",
      retryable: false,
      credentialMustPause: false,
      retryAfterMs: Number.isInteger(retryAfterMs) && retryAfterMs >= 0 ? Math.min(retryAfterMs, 300_000) : null
    });
  }
  if (normalizedCode === "timeout" || normalizedCode === "abort_error") {
    return Object.freeze({ category: "timeout", retryable: true, credentialMustPause: false, retryAfterMs: null });
  }
  return Object.freeze({
    category: "provider_error",
    retryable: status === null || status >= 500,
    credentialMustPause: false,
    retryAfterMs: null
  });
}
