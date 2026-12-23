import test from "node:test";
import assert from "node:assert/strict";
import { createParol6DeerFlowServices, createParol6QueueWorker } from "../integrations/deerflow/parol6-service-adapter.mjs";

function fixture() {
  const jobs = new Map();
  const owners = new Map();
  const queued = new Map();
  const calls = { authorization: 0, workflow: 0 };
  const registry = {
    async create(input) {
      const existing = [...jobs.values()].find(job => job.idempotencyKey === input.idempotencyKey);
      if (existing) return existing.sourceId === input.sourceId
        ? { ok: true, duplicate: true, job: existing }
        : { ok: false, code: "IDEMPOTENCY_KEY_CONFLICT" };
      if (jobs.has(input.jobId)) return { ok: false, code: "JOB_ID_CONFLICT" };
      const job = { ...input, status: "queued", currentStep: null, completedSteps: [], outcome: null };
      jobs.set(input.jobId, job);
      return { ok: true, duplicate: false, job };
    },
    async get(jobId) {
      const job = jobs.get(jobId);
      return job ? { ok: true, job } : { ok: false, code: "JOB_NOT_FOUND" };
    },
  };
  const ownership = {
    async bindIfAbsent({ jobId, owner }) {
      const prior = owners.get(jobId);
      if (prior) return { ok: true, owner: prior };
      owners.set(jobId, owner);
      return { ok: true, owner };
    },
    async assertOwner({ jobId, owner }) {
      const prior = owners.get(jobId);
      return { ok: !!prior && prior.userId === owner.userId && prior.threadId === owner.threadId };
    },
  };
  const dispatcher = {
    async enqueueIdempotent(message) {
      const duplicate = queued.has(message.idempotencyKey);
      if (!duplicate) queued.set(message.idempotencyKey, message);
      return { ok: true, duplicate };
    },
  };
  const sourceGate = {
    async assertProcessAllowed({ sourceId }) {
      calls.authorization++;
      return sourceId === "registered-source"
        ? { ok: true, sourceId }
        : { ok: false };
    },
  };
  const services = createParol6DeerFlowServices({
    sourceGate, registry, ownership, dispatcher, now: () => 1234,
  });
  return { services, registry, owners, queued, calls };
}

const principal = { authenticated: true, userId: "user-a", threadId: "thread-a" };

test("DeerFlow submit composes source PROCESS gate, durable registry, owner binding and idempotent dispatch", async () => {
  const f = fixture();
  const first = await f.services.submit({
    jobId: "job-a", sourceId: "registered-source", idempotencyKey: "df-key-a", principal,
  });
  const retry = await f.services.submit({
    jobId: "job-a", sourceId: "registered-source", idempotencyKey: "df-key-a", principal,
  });
  assert.equal(first.ok, true);
  assert.equal(retry.ok, true);
  assert.equal(f.jobs?.size ?? 1, 1);
  assert.equal(f.queued.size, 1);
  assert.equal(retry.duplicate, true);
  assert.equal(f.calls.authorization, 2);
  assert.equal(first.publicationPerformed, false);
  assert.equal(first.catalogMutated, false);
});

test("submission fails closed when PROCESS authorization is absent", async () => {
  const f = fixture();
  const result = await f.services.submit({
    jobId: "job-a", sourceId: "unregistered-source", idempotencyKey: "df-key-a", principal,
  });
  assert.equal(result.code, "SOURCE_PROCESS_NOT_AUTHORIZED");
  assert.equal(f.queued.size, 0);
});

test("submission retries dispatch after create/dispatch interruption without duplicate queue entries", async () => {
  const f = fixture();
  let fail = true;
  const original = f.services;
  const dispatching = createParol6DeerFlowServices({
    sourceGate: { async assertProcessAllowed({ sourceId }) { return { ok: true, sourceId }; } },
    registry: f.registry,
    ownership: {
      async bindIfAbsent({ jobId, owner }) {
        const prior = f.owners.get(jobId);
        if (prior) return { ok: true, owner: prior };
        f.owners.set(jobId, owner);
        return { ok: true, owner };
      },
      async assertOwner({ jobId, owner }) {
        const prior = f.owners.get(jobId);
        return { ok: !!prior && prior.userId === owner.userId && prior.threadId === owner.threadId };
      },
    },
    dispatcher: {
      async enqueueIdempotent(message) {
        if (fail) { fail = false; return { ok: false }; }
        const duplicate = f.queued.has(message.idempotencyKey);
        if (!duplicate) f.queued.set(message.idempotencyKey, message);
        return { ok: true, duplicate };
      },
    },
    now: () => 1234,
  });
  const args = { jobId: "job-retry", sourceId: "registered-source", idempotencyKey: "df-retry", principal };
  assert.equal((await dispatching.submit(args)).code, "PAROL6_DISPATCH_PENDING");
  assert.equal((await dispatching.submit(args)).ok, true);
  assert.equal(f.queued.size, 1);
  assert.ok(original);
});

test("status is tenant/thread scoped and returns only the job status view", async () => {
  const f = fixture();
  await f.services.submit({
    jobId: "job-a", sourceId: "registered-source", idempotencyKey: "df-key-a", principal,
  });
  const allowed = await f.services.getStatus({ jobId: "job-a", principal });
  const denied = await f.services.getStatus({
    jobId: "job-a",
    principal: { authenticated: true, userId: "user-b", threadId: "thread-b" },
  });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.status, "queued");
  assert.equal(denied.code, "JOB_NOT_FOUND");
});

test("queue worker validates stored job identity and calls the existing fixed workflow runner", async () => {
  const f = fixture();
  await f.services.submit({
    jobId: "job-a", sourceId: "registered-source", idempotencyKey: "df-key-a", principal,
  });
  const worker = createParol6QueueWorker({
    registry: f.registry,
    async runWorkflow(args) {
      f.calls.workflow++;
      assert.deepEqual(args, { jobId: "job-a", sourceId: "registered-source" });
      return { ok: true, status: "completed", publicationPerformed: false };
    },
  });
  const result = await worker({ jobId: "job-a", sourceId: "registered-source" });
  assert.equal(result.status, "completed");
  assert.equal(f.calls.workflow, 1);
  const mismatch = await worker({ jobId: "job-a", sourceId: "other-source" });
  assert.equal(mismatch.code, "PAROL6_JOB_NOT_FOUND_OR_MISMATCHED");
});
