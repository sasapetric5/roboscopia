import test from "node:test";
import assert from "node:assert/strict";
import { Parol6JobRegistry } from "../adapters/parol6-job-registry.mjs";
import { createParol6WorkflowRunner, PAROL6_STEPS } from "../adapters/parol6-workflow.mjs";

function makeStorage() {
  const data = new Map();
  return {
    async get(k) { return structuredClone(data.get(k)); },
    async transaction(fn) {
      const staged = new Map(data);
      const result = await fn({ async get(k){return structuredClone(staged.get(k));}, async put(k,v){staged.set(k,structuredClone(v));} });
      data.clear(); for(const [k,v] of staged)data.set(k,v); return result;
    },
  };
}
async function setup(handlers) {
  const registry = new Parol6JobRegistry(makeStorage(), { now:()=>200 });
  await registry.create({ jobId:"job-1", idempotencyKey:"idem-1", workflowId:"parol6-document-v1", sourceId:"source-1", createdAt:100 });
  const runner = createParol6WorkflowRunner({ handlers, registry, now:()=>200, timeoutMs:100 });
  return { registry, runner };
}
const passing = Object.fromEntries(PAROL6_STEPS.map(step=>[step,async()=>({status:"passed",summary:step,evidenceRefs:["ref:"+step]})]));

test("runs all PAROL6 stages sequentially without publishing", async () => {
  const {registry,runner}=await setup(passing);
  const result=await runner({jobId:"job-1",sourceId:"source-1"});
  assert.equal(result.status,"completed");
  assert.equal(result.publicationPerformed,false);
  assert.deepEqual(result.results.map(x=>x.step),PAROL6_STEPS);
  assert.equal((await registry.get("job-1")).job.status,"completed");
});

test("rights uncertainty stops the workflow in review quarantine", async () => {
  const handlers={...passing,rights:async()=>({status:"needs_verification",reasonCode:"RIGHTS_NOT_CLEARED"})};
  const {registry,runner}=await setup(handlers);
  const result=await runner({jobId:"job-1",sourceId:"source-1"});
  assert.equal(result.status,"needs_review");
  assert.equal(result.results.length,4);
  assert.equal((await registry.get("job-1")).job.status,"needs_review");
});

test("quarantine result stops later stages", async () => {
  let reviewCalled=false;
  const handlers={...passing,evidence:async()=>({status:"quarantine",reasonCode:"EVIDENCE_CONFLICT"}),rights:async()=>{reviewCalled=true;return {status:"passed"};}};
  const {runner}=await setup(handlers);
  const result=await runner({jobId:"job-1",sourceId:"source-1"});
  assert.equal(result.status,"needs_review");
  assert.equal(reviewCalled,false);
});

test("needs_verification at every stage stops later stages and never completes", async () => {
  for (let index = 0; index < PAROL6_STEPS.length; index++) {
    const blockedStep = PAROL6_STEPS[index];
    const called = [];
    const handlers = Object.fromEntries(PAROL6_STEPS.map(step => [step, async () => {
      called.push(step);
      return step === blockedStep
        ? { status: "needs_verification", reasonCode: "UNRESOLVED_" + step.toUpperCase() }
        : { status: "passed" };
    }]));
    const { registry, runner } = await setup(handlers);
    const result = await runner({ jobId: "job-1", sourceId: "source-1" });
    assert.equal(result.status, "needs_review", blockedStep);
    assert.deepEqual(called, PAROL6_STEPS.slice(0, index + 1), blockedStep);
    assert.equal((await registry.get("job-1")).job.status, "needs_review", blockedStep);
  }
});

test("unresolved extraction and evidence cannot advance into rights or review", async () => {
  for (const blockedStep of ["extraction", "evidence"]) {
    const called = [];
    const handlers = Object.fromEntries(PAROL6_STEPS.map(step => [step, async () => {
      called.push(step);
      return step === blockedStep ? { status: "needs_verification" } : { status: "passed" };
    }]));
    const { runner } = await setup(handlers);
    const result = await runner({ jobId: "job-1", sourceId: "source-1" });
    assert.equal(result.status, "needs_review");
    assert.equal(called.includes("rights"), false);
    assert.equal(called.includes("review"), false);
  }
});

test("invalid handler output and timeout fail closed", async () => {
  const invalid={...passing,evidence:async()=>({status:"passed",summary:"x".repeat(501)})};
  const a=await setup(invalid);
  assert.equal((await a.runner({jobId:"job-1",sourceId:"source-1"})).code,"STEP_EXECUTION_FAILED");
  const slow={...passing,research:async()=>new Promise(resolve=>setTimeout(resolve,200))};
  const b=await setup(slow);
  assert.equal((await b.runner({jobId:"job-1",sourceId:"source-1"})).code,"STEP_TIMEOUT");
});

test("only trusted registered handlers are accepted", async () => {
  const registry=new Parol6JobRegistry(makeStorage());
  assert.throws(()=>createParol6WorkflowRunner({handlers:{},registry}),/PAROL6_HANDLER_REQUIRED/);
});
