import test from "node:test";
import assert from "node:assert/strict";
import { orchestrateModelRuntime } from "../ai/runtime-orchestrator.mjs";

const winner = {
  taskId: "source_research", recommendation: "winner_supported", winner: "model-x", minimumCases: 3,
  models: [{ modelId: "model-x", sampleCount: 3, passedCount: 3, qualitySampleCount: 3, meanQualityScore: 0.9 }]
};
const env = {
  ROBO_GEMINI_API_KEY_1: "test-secret-value",
  ROBO_AI_ENABLE_GEMINI_1: "true",
  ROBO_AI_MODEL_VERIFIED_GEMINI: "true",
  ROBO_AI_MODEL_GEMINI: "model-x",
  ROBO_AI_FREE_CONFIRMED_GEMINI: "true"
};
const quota = { "gemini-account": { status: "available", remainingRequests: 10, billingMode: "free", spendCeilingUsd: 0 } };
const health = { "gemini-1": { status: "healthy" } };

test("orchestrator composes inventory, adapter contracts and a fail-closed plan", () => {
  const result = orchestrateModelRuntime({
    taskFamily: "source_research", env, benchmarkSummary: winner, quotaByGroup: quota, healthByCredential: health
  });
  assert.equal(result.mode, "offline_orchestration");
  assert.equal(result.inventory.length, 7);
  assert.equal(result.adapterContracts.find(x => x.credentialId === "gemini-1").available, true);
  assert.equal(result.adapterContracts.find(x => x.credentialId === "gemini-1").transportImplemented, true);
  assert.equal(result.plan.status, "blocked");
  assert.ok(result.plan.globalBlockers.includes("RUNTIME_DISABLED"));
  assert.ok(result.plan.globalBlockers.includes("LIVE_INFERENCE_NOT_AUTHORIZED"));
  assert.equal(result.plan.rejected.some(x => x.credentialId === "gemini-1" && x.blockers.includes("PROVIDER_ADAPTER_MISSING")), false);
  assert.equal(result.executionAllowed, false);
  assert.equal(result.sideEffects.networkRequests, 0);
  assert.equal(JSON.stringify(result).includes("test-secret-value"), false);
});

test("no-winner benchmark cannot create a runtime plan", () => {
  const result = orchestrateModelRuntime({
    taskFamily: "source_research", env, benchmarkSummary: { ...winner, recommendation: "no_winner", winner: null },
    quotaByGroup: quota, healthByCredential: health
  });
  assert.equal(result.plan.status, "blocked");
  assert.ok(result.plan.rejected.some(x => x.blockers.includes("TASK_BENCHMARK_NOT_QUALIFIED")));
});

test("unknown task family fails closed", () => {
  assert.throws(() => orchestrateModelRuntime({ taskFamily: "unknown", env }), /MODEL_RUNTIME_TASK_FAMILY_INVALID/);
});

test("simulation requires explicit opt-in and remains side-effect free", () => {
  assert.throws(() => orchestrateModelRuntime({ taskFamily: "source_research", env, simulation: {} }),
    /MODEL_ORCHESTRATOR_SIMULATION_NOT_EXPLICITLY_ENABLED/);
  const result = orchestrateModelRuntime({
    taskFamily: "source_research", env, simulation: { enabled: true, candidates: [] }
  });
  assert.equal(result.simulation.status, "simulated_blocked");
  assert.equal(result.simulation.sideEffects.networkRequests, 0);
  assert.equal(result.sideEffects.publication, false);
});

test("unknown quota and provider health remain blocked", () => {
  const result = orchestrateModelRuntime({
    taskFamily: "source_research", env, benchmarkSummary: winner,
    quotaByGroup: {}, healthByCredential: {}
  });
  const blocked = result.plan.rejected.find(x => x.credentialId === "gemini-1");
  assert.ok(blocked.blockers.includes("FREE_QUOTA_NOT_CONFIRMED"));
  assert.ok(blocked.blockers.includes("PROVIDER_NOT_HEALTHY"));
});
