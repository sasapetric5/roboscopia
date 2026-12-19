// Roboscopia-owned AI provider inventory and fail-closed readiness gate.
// Adapted from provider-pool and credential-lifecycle patterns in CEOAI-WORKER.
// This module never performs network calls and never returns secret values.

const freeze = value => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
};

const CREDENTIALS = freeze([
  {
    credentialId: "nvidia-1",
    providerId: "nvidia",
    providerName: "NVIDIA",
    secretBinding: "ROBO_NVIDIA_API_KEY_1",
    quotaGroup: "nvidia-account",
    requestedModelId: "nvidia/nemotron-3-ultra-550b-a55b",
    supportedModelIds: ["nvidia/nemotron-3-ultra-550b-a55b"],
    modelBinding: "ROBO_AI_MODEL_NVIDIA",
    freeUseEligible: true,
    billingRequirement: "NVIDIA hosted trial endpoint; respect account-specific rate and token quotas.",
    priority: 10
  },
  {
    credentialId: "kimi-1",
    providerId: "nvidia",
    providerName: "NVIDIA hosted Kimi",
    secretBinding: "ROBO_NVIDIA_KIMI_API_KEY",
    quotaGroup: "nvidia-kimi-account",
    requestedModelId: "moonshotai/kimi-k3.1-pro",
    supportedModelIds: ["moonshotai/kimi-k3.1-pro"],
    modelBinding: "ROBO_AI_MODEL_KIMI",
    freeUseEligible: true,
    billingRequirement: "Owner-confirmed NVIDIA package access; enforce the account's stated token quota and verify endpoint availability before activation.",
    priority: 15
  },
  {
    credentialId: "nvidia-2",
    providerId: "nvidia",
    providerName: "NVIDIA",
    secretBinding: "ROBO_NVIDIA_API_KEY_2",
    quotaGroup: "nvidia-account",
    requestedModelId: "nvidia/nemotron-3-ultra-550b-a55b",
    supportedModelIds: ["nvidia/nemotron-3-ultra-550b-a55b", "moonshotai/kimi-k3.1-pro"],
    modelBinding: "ROBO_AI_MODEL_NVIDIA",
    freeUseEligible: true,
    billingRequirement: "NVIDIA hosted endpoint advertises a free API endpoint; account quota and terms must be confirmed.",
    priority: 20
  },
  {
    credentialId: "gemini-1",
    providerId: "gemini",
    providerName: "Google Gemini",
    secretBinding: "ROBO_GEMINI_API_KEY_1",
    quotaGroup: "gemini-account",
    requestedModelId: null,
    modelBinding: "ROBO_AI_MODEL_GEMINI",
    freeUseEligible: true,
    billingRequirement: "Free-tier eligibility and model-specific quota must be confirmed for the Roboscopia Google project; billing is not enabled.",
    priority: 10
  },
  {
    credentialId: "gemini-2",
    providerId: "gemini",
    providerName: "Google Gemini",
    secretBinding: "ROBO_GEMINI_API_KEY_2",
    quotaGroup: "gemini-account",
    requestedModelId: null,
    modelBinding: "ROBO_AI_MODEL_GEMINI",
    freeUseEligible: true,
    billingRequirement: "Free-tier eligibility and model-specific quota must be confirmed for the Roboscopia Google project; billing is not enabled.",
    priority: 20
  },
  {
    credentialId: "mistral-1",
    providerId: "mistral",
    providerName: "Mistral",
    secretBinding: "ROBO_MISTRAL_API_KEY",
    quotaGroup: "mistral-account",
    requestedModelId: null,
    modelBinding: "ROBO_AI_MODEL_MISTRAL",
    freeUseEligible: true,
    runtimeProbeRequired: true,
    billingRequirement: "Owner reports API key created without payment details; verify live inference because Mistral Free mode documentation may reject API requests with HTTP 402.",
    priority: 10
  },
  {
    credentialId: "openrouter-1",
    providerId: "openrouter",
    providerName: "OpenRouter",
    secretBinding: "ROBO_OPENROUTER_API_KEY",
    quotaGroup: "openrouter-account",
    requestedModelId: "openrouter/free",
    modelBinding: "ROBO_AI_MODEL_OPENROUTER",
    freeUseEligible: true,
    billingRequirement: "Use only the zero-priced openrouter/free router; enforce the current no-credit free limit of 50 requests/day and do not purchase credits.",
    priority: 10
  }
]);

const PROVIDER_IDS = new Set(CREDENTIALS.map(item => item.providerId));
const TRUE = value => typeof value === "string" && value.trim() === "true";
const upper = value => value.replace(/-/g, "_").toUpperCase();
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

function plain(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function safeModelId(value) {
  return typeof value === "string" && value.length <= 200 && MODEL_ID.test(value.trim())
    ? value.trim()
    : null;
}

export function listRoboscopiaProviderDefinitions() {
  return CREDENTIALS.map(item => ({ ...item }));
}

export function getRoboscopiaProviderDefinition(credentialId) {
  const item = CREDENTIALS.find(candidate => candidate.credentialId === credentialId);
  return item ? { ...item } : null;
}

/**
 * Returns operational metadata only. Secret values are inspected for presence
 * but are never copied into the result, logs, or persisted configuration.
 */
export function getRoboscopiaProviderInventory(env = {}) {
  if (!plain(env)) throw new TypeError("INVALID_PROVIDER_ENVIRONMENT");

  return CREDENTIALS.map(item => {
    const credentialFlag = "ROBO_AI_ENABLE_" + upper(item.credentialId);
    const modelVerifiedFlag = "ROBO_AI_MODEL_VERIFIED_" + upper(item.providerId);
    const runtimeProbePassed = item.runtimeProbeRequired !== true || TRUE(env["ROBO_AI_PROBE_PASSED_" + upper(item.providerId)]);
    const freeConfirmedFlag = "ROBO_AI_FREE_CONFIRMED_" + upper(item.providerId);
    const secret = env[item.secretBinding];
    const secretConfigured = typeof secret === "string" && secret.trim().length >= 8;
    const enabled = TRUE(env[credentialFlag]);
    const modelVerified = TRUE(env[modelVerifiedFlag]);
    const freeUseConfirmed = TRUE(env[freeConfirmedFlag]);
    const configuredModel = typeof env[item.modelBinding] === "string" && env[item.modelBinding].trim()
      ? env[item.modelBinding].trim()
      : item.requestedModelId;
    const modelId = modelVerified ? safeModelId(configuredModel) : null;

    let status = "not_configured";
    if (!secretConfigured) status = "credential_missing";
    else if (!enabled) status = "disabled";
    else if (!modelVerified || !modelId) status = "model_unverified";
    else if (!item.freeUseEligible) status = "paid_activation_blocked";
    else if (!freeUseConfirmed) status = "free_use_unconfirmed";
    else if (!runtimeProbePassed) status = "runtime_probe_required";
    else status = "ready";

    return {
      credentialId: item.credentialId,
      providerId: item.providerId,
      providerName: item.providerName,
      secretBinding: item.secretBinding,
      quotaGroup: item.quotaGroup,
      requestedModelId: item.requestedModelId,
      supportedModelIds: item.supportedModelIds ?? (item.requestedModelId ? [item.requestedModelId] : []),
      runtimeProbeRequired: item.runtimeProbeRequired === true,
      runtimeProbePassed,
      openRouterModelAlias: item.openRouterModelAlias ?? null,
      modelId,
      freeUseEligible: item.freeUseEligible,
      billingRequirement: item.billingRequirement,
      secretConfigured,
      enabled,
      modelVerified,
      freeUseConfirmed,
      paidUseAllowed: false,
      ready: status === "ready",
      status,
      priority: item.priority
    };
  });
}

/**
 * Returns only candidates that have an owner-configured secret, an explicit
 * enable switch, a verified model ID and an explicit free-use confirmation.
 * Paid-only providers are blocked even if their enable flags are set.
 * The returned object contains a secret binding name, never the secret itself.
 */
export function getRoboscopiaEligibleProviderCandidates(env = {}) {
  return getRoboscopiaProviderInventory(env)
    .filter(item => item.ready)
    .sort((a, b) => a.priority - b.priority || a.credentialId.localeCompare(b.credentialId))
    .map(({ credentialId, providerId, providerName, secretBinding, quotaGroup, modelId, priority }) => ({
      credentialId, providerId, providerName, secretBinding, quotaGroup, modelId, priority,
      paidUseAllowed: false
    }));
}

export function isKnownRoboscopiaProvider(providerId) {
  return typeof providerId === "string" && PROVIDER_IDS.has(providerId);
}
