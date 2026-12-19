/**
 * Roboscopia Engineering Orchestrator.
 *
 * Deterministic, sequential coordinator for architecture, implementation,
 * independent review, QA, and release-readiness stages. Stage workers are
 * injected by a trusted caller; this module grants no tools or permissions.
 * It never writes files, calls networks, commits, merges, deploys, or publishes.
 */

const STAGES = Object.freeze([
  { id: "architecture", ready: "planReady" },
  { id: "implementation", ready: "implemented" },
  { id: "review", ready: "approved" },
  { id: "qa", ready: "passed" },
  { id: "release_readiness", ready: "ready" },
]);
const MAX_RESULT_BYTES = 64 * 1024;
const FORBIDDEN_TRUE = new Set([
  "externalNetwork", "filesystemWrite", "credentialAccess", "catalogMutation",
  "rightsDecision", "factualApproval", "publication", "merge", "deployment",
  "productionMutation",
]);
const POLICY = Object.freeze({
  externalNetwork: false,
  filesystemWrite: false,
  credentialAccess: false,
  catalogMutation: false,
  rightsDecision: false,
  factualApproval: false,
  publication: false,
  merge: false,
  deployment: false,
  productionMutation: false,
});

const plain = value => value !== null && typeof value === "object" &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function safeClone(value) {
  try {
    const encoded = JSON.stringify(value);
    if (typeof encoded !== "string" || new TextEncoder().encode(encoded).byteLength > MAX_RESULT_BYTES) return null;
    return JSON.parse(encoded);
  } catch {
    return null;
  }
}

function failure(code, stage, completed = []) {
  return {
    ok: false,
    orchestratorId: "roboscopia_engineering_orchestrator",
    code,
    blockedAt: stage,
    completedStages: completed,
    policy: POLICY,
  };
}

export function createEngineeringOrchestrator({ workers } = {}) {
  if (!plain(workers)) throw new TypeError("ENGINEERING_WORKERS_REQUIRED");
  for (const stage of STAGES) {
    if (!workers[stage.id] || typeof workers[stage.id].run !== "function") {
      throw new TypeError(`ENGINEERING_WORKER_REQUIRED:${stage.id}`);
    }
  }

  return Object.freeze({
    async run({ workId, objective, constraints = [] } = {}) {
      if (typeof workId !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(workId) ||
          typeof objective !== "string" || !objective.trim() || objective.length > 4000 ||
          !Array.isArray(constraints) || constraints.length > 50 ||
          constraints.some(item => typeof item !== "string" || !item.trim() || item.length > 1000)) {
        return failure("INVALID_WORK_REQUEST", "input");
      }

      const request = safeClone({ workId, objective: objective.trim(), constraints });
      if (!request) return failure("WORK_REQUEST_TOO_LARGE", "input");
      const completed = [];

      for (const stage of STAGES) {
        const context = Object.freeze({
          work: request,
          priorStages: safeClone(completed),
          stage: stage.id,
          policy: POLICY,
        });
        let raw;
        try {
          raw = await workers[stage.id].run(context);
        } catch {
          return failure("STAGE_EXECUTION_FAILED", stage.id, completed);
        }
        if (!plain(raw)) return failure("INVALID_STAGE_RESULT", stage.id, completed);

        const result = safeClone(raw);
        if (!result) return failure("STAGE_RESULT_TOO_LARGE_OR_UNSERIALIZABLE", stage.id, completed);
        if (plain(result.policy) && Object.entries(result.policy).some(([key, value]) =>
          FORBIDDEN_TRUE.has(key) && value === true)) {
          return failure("STAGE_POLICY_VIOLATION", stage.id, completed);
        }
        if (result.ok !== true || result[stage.ready] !== true) {
          return failure("STAGE_GATE_NOT_PASSED", stage.id, completed);
        }

        completed.push(Object.freeze({
          id: stage.id,
          ready: true,
          evidence: result.evidence ?? null,
          summary: typeof result.summary === "string" ? result.summary.slice(0, 2000) : null,
        }));
      }

      return {
        ok: true,
        orchestratorId: "roboscopia_engineering_orchestrator",
        workId,
        completedStages: completed,
        outcome: "ENGINEERING_RELEASE_READY",
        nextAction: "OWNER_OR_EXISTING_RELEASE_PROCESS_DECIDES",
        policy: POLICY,
        limitations: [
          "This coordinator does not create or modify code by itself; worker capabilities are injected.",
          "Review approval is engineering review only, not factual approval or rights clearance.",
          "Release readiness does not merge, deploy, publish, or change production.",
        ],
      };
    },
  });
}
