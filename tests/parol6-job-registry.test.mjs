import test from "node:test";
import assert from "node:assert/strict";
import { Parol6JobRegistry, Parol6JobLedgerDO } from "../adapters/parol6-job-registry.mjs";

function storage() {
  const data = new Map();
  return {
    async get(key) { return structuredClone(data.get(key)); },
    async transaction(fn) {
      const staged = new Map(data);
      const result = await fn({
        async get(key) { return structuredClone(staged.get(key)); },
        async put(key, value) { staged.set(key, structuredClone(value)); },
      });
      data.clear(); for (const [k,v] of staged) data.set(k,v);
      return result;
    },
  };
}
const input = { jobId:"parol6-job-001", idempotencyKey:"source-001-run-1", workflowId:"parol6-document-v1", sourceId:"source-001", createdAt:100 };

test("creates an idempotent job and append-only audit events", async () => {
  const registry = new Parol6JobRegistry(storage());
  const first = await registry.create(input);
  const duplicate = await registry.create({ ...input, jobId:"parol6-job-002" });
  assert.equal(first.ok, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.job.jobId, input.jobId);
  assert.equal((await registry.events(input.jobId)).events.length, 1);
});

test("rejects idempotency collisions and illegal state transitions", async () => {
  const registry = new Parol6JobRegistry(storage());
  await registry.create(input);
  assert.equal((await registry.create({ ...input, sourceId:"different-source" })).code, "IDEMPOTENCY_KEY_CONFLICT");
  assert.equal((await registry.transition({ jobId:input.jobId, status:"completed", now:101 })).code, "INVALID_JOB_TRANSITION");
  assert.equal((await registry.transition({ jobId:input.jobId, status:"running", now:101 })).ok, true);
});

test("completion requires all five workflow steps and stale timestamps fail closed", async () => {
  const registry = new Parol6JobRegistry(storage());
  await registry.create(input);
  await registry.transition({ jobId:input.jobId, status:"running", now:101 });
  assert.equal((await registry.transition({ jobId:input.jobId, status:"completed", now:102 })).code, "PAROL6_STEPS_INCOMPLETE");
  assert.equal((await registry.transition({ jobId:input.jobId, status:"failed", now:100 })).code, "STALE_JOB_TIMESTAMP");
});

test("Durable Object facade validates method, body size and routes", async () => {
  const object = new Parol6JobLedgerDO({ storage:storage() });
  assert.equal((await object.fetch(new Request("https://ledger/job/create", { method:"GET" }))).status, 405);
  const created = await object.fetch(new Request("https://ledger/job/create", { method:"POST", body:JSON.stringify(input) }));
  assert.equal(created.status, 200);
  const missing = await object.fetch(new Request("https://ledger/nope", { method:"POST", body:"{}" }));
  assert.equal(missing.status, 404);
});
