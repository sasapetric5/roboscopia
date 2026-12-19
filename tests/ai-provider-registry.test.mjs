import test from "node:test";
import assert from "node:assert/strict";
import {
  getRoboscopiaEligibleProviderCandidates,
  getRoboscopiaProviderDefinition,
  getRoboscopiaProviderInventory,
  isKnownRoboscopiaProvider,
  listRoboscopiaProviderDefinitions
} from "../ai/provider-registry.mjs";

const expectedCredentials = [
  "nvidia-1", "kimi-1", "nvidia-2", "gemini-1", "gemini-2", "mistral-1", "openrouter-1"
];

function readyEnv() {
  return {
    ROBO_NVIDIA_API_KEY_1: "test-nvidia-secret-0001",
    ROBO_NVIDIA_API_KEY_2: "test-nvidia-secret-0002",
    ROBO_NVIDIA_KIMI_API_KEY: "test-kimi-secret-0001",
    ROBO_GEMINI_API_KEY_1: "test-gemini-secret-0001",
    ROBO_GEMINI_API_KEY_2: "test-gemini-secret-0002",
    ROBO_MISTRAL_API_KEY: "test-mistral-secret",
    ROBO_OPENROUTER_API_KEY: "test-openrouter-secret",
    ROBO_AI_ENABLE_NVIDIA_1: "true",
    ROBO_AI_ENABLE_NVIDIA_2: "true",
    ROBO_AI_ENABLE_KIMI_1: "true",
    ROBO_AI_ENABLE_GEMINI_1: "true",
    ROBO_AI_ENABLE_GEMINI_2: "true",
    ROBO_AI_ENABLE_MISTRAL_1: "true",
    ROBO_AI_ENABLE_OPENROUTER_1: "true",
    ROBO_AI_MODEL_VERIFIED_NVIDIA: "true",
    ROBO_AI_MODEL_VERIFIED_GEMINI: "true",
    ROBO_AI_MODEL_VERIFIED_MISTRAL: "true",
    ROBO_AI_MODEL_VERIFIED_OPENROUTER: "true",
    ROBO_AI_FREE_CONFIRMED_NVIDIA: "true",
    ROBO_AI_FREE_CONFIRMED_GEMINI: "true",
    ROBO_AI_FREE_CONFIRMED_MISTRAL: "true",
    ROBO_AI_FREE_CONFIRMED_OPENROUTER: "true",
    ROBO_AI_MODEL_GEMINI: "gemini-flash-latest",
    ROBO_AI_MODEL_MISTRAL: "mistral-small-latest",
    ROBO_AI_MODEL_OPENROUTER: "openrouter/free"
  };
}

test("registry contains exactly the seven owner-listed API credential slots", () => {
  const items = listRoboscopiaProviderDefinitions();
  assert.deepEqual(items.map(item => item.credentialId), expectedCredentials);
  assert.equal(new Set(items.map(item => item.providerId)).size, 4);
});

test("NVIDIA Nemotron and Kimi use distinct credential slots", () => {
  assert.equal(getRoboscopiaProviderDefinition("nvidia-1").requestedModelId, "nvidia/nemotron-3-ultra-550b-a55b");
  assert.deepEqual(getRoboscopiaProviderDefinition("kimi-1").supportedModelIds, ["moonshotai/kimi-k3.1-pro"]);
  assert.equal(getRoboscopiaProviderDefinition("kimi-1").secretBinding, "ROBO_NVIDIA_KIMI_API_KEY");
  assert.equal(getRoboscopiaProviderDefinition("nvidia-1").supportedModelIds.includes("moonshotai/kimi-k3.1-pro"), false);
  assert.equal(getRoboscopiaProviderDefinition("nvidia-2").supportedModelIds.includes("moonshotai/kimi-k3.1-pro"), false);
  assert.equal(getRoboscopiaProviderDefinition("nvidia-1").requestedModelId, "nvidia/nemotron-3-ultra-550b-a55b");
});

test("OpenRouter defaults to the zero-priced free router, not the paid Kimi model", () => {
  assert.equal(getRoboscopiaProviderDefinition("openrouter-1").requestedModelId, "openrouter/free");
  assert.notEqual(getRoboscopiaProviderDefinition("openrouter-1").requestedModelId, "moonshotai/kimi-k3.1-pro");
});

test("requested models remain unverified until an explicit model check", () => {
  const inventory = getRoboscopiaProviderInventory({});
  assert.equal(inventory.find(item => item.credentialId === "nvidia-1").modelId, null);
});

test("no provider is eligible by default, even if secrets happen to exist", () => {
  const env = readyEnv();
  for (const key of Object.keys(env)) {
    if (key.startsWith("ROBO_AI_ENABLE_") || key.startsWith("ROBO_AI_MODEL_VERIFIED_") || key.startsWith("ROBO_AI_FREE_CONFIRMED_")) {
      delete env[key];
    }
  }
  assert.deepEqual(getRoboscopiaEligibleProviderCandidates(env), []);
});

test("only free-eligible, fully confirmed providers can enter the candidate pool", () => {
  const env = readyEnv();
  const candidates = getRoboscopiaEligibleProviderCandidates(env);
  assert.equal(candidates.length, 6);
  assert.deepEqual(candidates.map(item => item.credentialId).sort(),
    ["gemini-1", "gemini-2", "kimi-1", "nvidia-1", "nvidia-2", "openrouter-1"]);
  assert.ok(candidates.every(item => item.paidUseAllowed === false));
  assert.equal(candidates.find(item => item.credentialId === "openrouter-1").modelId, "openrouter/free");
});

test("Mistral Free mode remains blocked pending a successful runtime probe", () => {
  const env = readyEnv();
  const inventory = getRoboscopiaProviderInventory(env);
  assert.equal(inventory.find(item => item.credentialId === "mistral-1").status, "runtime_probe_required");
  assert.equal(inventory.find(item => item.credentialId === "mistral-1").freeUseEligible, true);
  const candidates = getRoboscopiaEligibleProviderCandidates(env);
  assert.equal(candidates.some(item => item.providerId === "mistral"), false);
});

test("truthy non-string values cannot activate a provider", () => {
  const env = readyEnv();
  env.ROBO_AI_ENABLE_OPENROUTER_1 = true;
  env.ROBO_AI_MODEL_VERIFIED_OPENROUTER = true;
  env.ROBO_AI_FREE_CONFIRMED_OPENROUTER = true;
  assert.equal(getRoboscopiaEligibleProviderCandidates(env).some(item => item.providerId === "openrouter"), false);
});

test("two Nemotron keys and two Gemini keys share their provider account quota groups; Kimi remains separate", () => {
  const items = listRoboscopiaProviderDefinitions();
  assert.equal(items.find(item => item.credentialId === "nvidia-1").quotaGroup,
    items.find(item => item.credentialId === "nvidia-2").quotaGroup);
  assert.notEqual(items.find(item => item.credentialId === "kimi-1").quotaGroup,
    items.find(item => item.credentialId === "nvidia-1").quotaGroup);
  assert.equal(items.find(item => item.credentialId === "gemini-1").quotaGroup,
    items.find(item => item.credentialId === "gemini-2").quotaGroup);
});

test("inventory and eligible candidates never return API key values", () => {
  const env = readyEnv();
  const serialized = JSON.stringify({
    inventory: getRoboscopiaProviderInventory(env),
    eligible: getRoboscopiaEligibleProviderCandidates(env)
  });
  for (const key of Object.keys(env).filter(name => name.includes("API_KEY"))) {
    assert.equal(serialized.includes(env[key]), false);
  }
  assert.match(serialized, /ROBO_OPENROUTER_API_KEY/);
  assert.equal(serialized.includes("test-moonshot-secret"), false);
});

test("unknown providers and credentials cannot be resolved dynamically", () => {
  assert.equal(isKnownRoboscopiaProvider("openrouter"), true);
  assert.equal(isKnownRoboscopiaProvider("unknown-provider"), false);
  assert.equal(getRoboscopiaProviderDefinition("attacker-controlled"), null);
});

test("invalid environment shape is rejected", () => {
  assert.throws(() => getRoboscopiaProviderInventory(null), /INVALID_PROVIDER_ENVIRONMENT/);
});

test("paid fallback is not enabled by any provider configuration", () => {
  assert.ok(listRoboscopiaProviderDefinitions().every(item => item.quotaGroup && item.secretBinding));
  assert.ok(getRoboscopiaProviderInventory(readyEnv()).every(item => item.paidUseAllowed === false));
});
