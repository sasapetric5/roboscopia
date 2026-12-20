// Deterministic composition root for Roboscopia's model runtime.
// It joins registry, adapter contracts, readiness planning and offline simulation.
// It never reads secret values, performs network I/O, or authorizes live inference.
import { getRoboscopiaProviderInventory } from "./provider-registry.mjs";
import { getProviderAdapterDefinition } from "./provider-adapters.mjs";
import { buildModelRuntimePlan, DEFAULT_MODEL_RUNTIME_POLICY } from "./model-runtime-readiness.mjs";
import { simulateModelRuntime, DEFAULT_RUNTIME_SIMULATION_POLICY } from "./runtime-simulation.mjs";

const plain = value => value !== null && typeof value === "object" &&
  !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

/**
 * Compose a fail-closed runtime view for one task family.
 * Simulation is opt-in and accepts a separate explicit simulation fixture.
 * Registered transport availability is distinct from permission to execute live inference.
 */
export function orchestrateModelRuntime({
  taskFamily,
  env = {},
  benchmarkSummary = null,
  quotaByGroup = {},
  healthByCredential = {},
  policy = DEFAULT_MODEL_RUNTIME_POLICY,
  simulation = null
} = {}) {
  if (typeof taskFamily !== "string" || !plain(env) ||
      !plain(quotaByGroup) || !plain(healthByCredential)) {
    throw new TypeError("MODEL_ORCHESTRATOR_INPUT_INVALID");
  }

  const inventory = getRoboscopiaProviderInventory(env).map(candidate => {
    const adapter = getProviderAdapterDefinition(candidate.credentialId);
    return {
      ...candidate,
      adapterContractAvailable: adapter !== null,
      adapterTransportImplemented: adapter?.transportImplemented === true,
      // A registered transport is available, but live execution remains independently gated.
      adapterAvailable: adapter?.transportImplemented === true
    };
  });

  const plan = buildModelRuntimePlan({
    taskFamily,
    candidates: inventory,
    benchmarkSummary,
    quotaByGroup,
    healthByCredential,
    policy
  });

  let simulationResult = null;
  if (simulation !== null) {
    if (!plain(simulation) || simulation.enabled !== true) {
      throw new Error("MODEL_ORCHESTRATOR_SIMULATION_NOT_EXPLICITLY_ENABLED");
    }
    simulationResult = simulateModelRuntime({
      taskFamily,
      candidates: simulation.candidates ?? [],
      benchmarkSummary,
      quotaByGroup,
      healthByCredential,
      outcomes: simulation.outcomes ?? [],
      state: simulation.state,
      policy: simulation.policy ?? { ...DEFAULT_RUNTIME_SIMULATION_POLICY, simulationEnabled: true },
      nowMs: simulation.nowMs ?? 0
    });
  }

  return Object.freeze({
    taskFamily,
    status: plan.status,
    mode: "offline_orchestration",
    inventory,
    adapterContracts: inventory.map(item => ({
      credentialId: item.credentialId,
      available: item.adapterContractAvailable,
      transportImplemented: item.adapterTransportImplemented
    })),
    plan,
    simulation: simulationResult,
    executionAllowed: false,
    sideEffects: {
      networkRequests: 0,
      credentialsRead: 0,
      spendAuthorizedUsd: 0,
      catalogMutation: false,
      evidenceApproval: false,
      publication: false
    }
  });
}
