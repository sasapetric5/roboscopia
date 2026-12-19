import test from "node:test";
import assert from "node:assert/strict";
import { createEngineeringOrchestrator } from "../agents/engineering-orchestrator.mjs";

const stages = ["architecture", "implementation", "review", "qa", "release_readiness"];
const passingWorkers = () => Object.fromEntries(stages.map((id, index) => {
  const gates = ["planReady", "implemented", "approved", "passed", "ready"];
  return [id, { run: async () => ({
    ok: true,
    [gates[index]]: true,
    summary: id + " complete",
    evidence: { checkId: "check-" + id },
    policy: { catalogMutation: false, publication: false, deployment: false }
  }) }];
}));

test("engineering orchestrator runs all five stages sequentially and returns release readiness only", async () => {
  const order = [];
  const workers = passingWorkers();
  for (const id of stages) {
    const original = workers[id].run;
    workers[id].run = async context => {
      order.push(id);
      assert.equal(context.stage, id);
      assert.equal(context.policy.deployment, false);
      return original(context);
    };
  }
  const result = await createEngineeringOrchestrator({ workers }).run({
    workId: "phase-1",
    objective: "Complete a bounded engineering change",
    constraints: ["No production mutation", "All required checks must pass"]
  });
  assert.equal(result.ok, true);
  assert.deepEqual(order, stages);
  assert.equal(result.outcome, "ENGINEERING_RELEASE_READY");
  assert.equal(result.policy.merge, false);
  assert.equal(result.policy.deployment, false);
  assert.equal(result.completedStages.length, 5);
});

test("engineering orchestrator stops immediately when a stage gate fails", async () => {
  let laterCalls = 0;
  const workers = passingWorkers();
  workers.review.run = async () => ({ ok: true, approved: false });
  for (const id of ["qa", "release_readiness"]) {
    workers[id].run = async () => { laterCalls++; return { ok: true, passed: true, ready: true }; };
  }
  const result = await createEngineeringOrchestrator({ workers }).run({
    workId: "blocked-review",
    objective: "Review a change"
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "STAGE_GATE_NOT_PASSED");
  assert.equal(result.blockedAt, "review");
  assert.equal(laterCalls, 0);
});

test("engineering orchestrator rejects missing workers and malformed requests", async () => {
  assert.throws(() => createEngineeringOrchestrator({ workers: {} }), /ENGINEERING_WORKER_REQUIRED/);
  const orchestrator = createEngineeringOrchestrator({ workers: passingWorkers() });
  assert.equal((await orchestrator.run({ workId: "../unsafe", objective: "x" })).code, "INVALID_WORK_REQUEST");
  assert.equal((await orchestrator.run({ workId: "ok", objective: " " })).code, "INVALID_WORK_REQUEST");
});

test("engineering orchestrator blocks worker attempts to escalate forbidden authority", async () => {
  const workers = passingWorkers();
  workers.implementation.run = async () => ({
    ok: true, implemented: true,
    policy: { catalogMutation: true }
  });
  const result = await createEngineeringOrchestrator({ workers }).run({
    workId: "policy-check",
    objective: "Implement a safe change"
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "STAGE_POLICY_VIOLATION");
  assert.equal(result.blockedAt, "implementation");
});

test("engineering orchestrator contains worker exceptions and oversized outputs", async () => {
  const throwing = passingWorkers();
  throwing.architecture.run = async () => { throw new Error("secret detail"); };
  const failed = await createEngineeringOrchestrator({ workers: throwing }).run({
    workId: "exception",
    objective: "Handle an exception"
  });
  assert.equal(failed.code, "STAGE_EXECUTION_FAILED");

  const oversized = passingWorkers();
  oversized.architecture.run = async () => ({ ok: true, planReady: true, data: "x".repeat(70000) });
  const tooLarge = await createEngineeringOrchestrator({ workers: oversized }).run({
    workId: "oversized",
    objective: "Bound output"
  });
  assert.equal(tooLarge.code, "STAGE_RESULT_TOO_LARGE_OR_UNSERIALIZABLE");
});
