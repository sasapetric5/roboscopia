import test from "node:test";
import assert from "node:assert/strict";
import { RoboscopiaSpiderLedgerDO } from "../adapters/roboscopia-spider-ledger-do.mjs";
import { enqueueParol6Workflow, createParol6QueueHandler, createParol6CloudflareDispatcher } from "../worker/parol6-queue.mjs";
import { createParol6CloudflareServices } from "../worker/parol6-cloudflare-services.mjs";

function makeStorage() {
  const data = new Map();
  let tail = Promise.resolve();
  return {
    async get(key) { return structuredClone(data.get(key)); },
    async put(key, value) { data.set(key, structuredClone(value)); },
    async setAlarm() {},
    async deleteAll() { data.clear(); },
    async transaction(fn) {
      let release;
      const previous = tail;
      tail = new Promise(resolve => { release = resolve; });
      await previous;
      try {
        const staged = new Map(data);
        const result = await fn({
          async get(key) { return structuredClone(staged.get(key)); },
          async put(key, value) { staged.set(key, structuredClone(value)); },
        });
        data.clear();
        for (const [key, value] of staged) data.set(key, value);
        return result;
      } finally { release(); }
    },
  };
}

function runtime() {
  const objects = new Map();
  const sent = [];
  const env = {
    ROBO_SPIDER_LEDGER: {
      idFromName(name) { return name; },
      get(id) {
        if (!objects.has(id)) objects.set(id, new RoboscopiaSpiderLedgerDO({ storage: makeStorage() }));
        const instance = objects.get(id);
        return { fetch: (url, init = {}) => instance.fetch(new Request(url, init)) };
      },
    },
    ROBO_SPIDER_QUEUE: { async send(body) { sent.push(structuredClone(body)); } },
  };
  return { env, sent };
}

const principal = { authenticated: true, userId: "owner-1", threadId: "thread-1" };
const sourceGate = { async assertProcessAllowed({ sourceId, principal: actor }) {
  assert.equal(actor?.authenticated, true);
  return { ok: true, sourceId };
} };
const request = {
  jobId: "parol6-queue-job-001", sourceId: "src-0001",
  idempotencyKey: "df-request-001", principal, sourceGate, now: () => 100,
};

test("producer rechecks PROCESS authorization and does not create or enqueue on denial", async () => {
  const { env, sent } = runtime();
  const denied = await enqueueParol6Workflow(env, {
    ...request, sourceGate: { async assertProcessAllowed() { return { ok: false }; } },
  });
  assert.equal(denied.code, "SOURCE_PROCESS_NOT_AUTHORIZED");
  assert.equal(sent.length, 0);
  const missing = await env.ROBO_SPIDER_LEDGER.get("job:" + request.jobId).fetch(
    new Request("https://ledger.internal/job/parol6-worker-get", {
      method: "POST", body: JSON.stringify({ jobId: request.jobId }),
    }),
  );
  assert.equal(missing.status, 404);
});

test("producer creates owner-bound durable job and retries enqueue idempotently", async () => {
  const { env, sent } = runtime();
  const first = await enqueueParol6Workflow(env, request);
  const second = await enqueueParol6Workflow(env, request);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(second.duplicate, true);
  assert.equal(sent.length, 2); // Queue is at-least-once; the DO lease deduplicates execution.
  assert.equal(sent[0].kind, "parol6_workflow");
  const response = await env.ROBO_SPIDER_LEDGER.get("job:" + request.jobId).fetch(
    new Request("https://ledger.internal/job/parol6-get", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jobId: request.jobId, userId: principal.userId, threadId: principal.threadId }),
    }),
  );
  const status = await response.json();
  assert.equal(status.state.status, "queued");
  assert.equal(status.state.userId, principal.userId);
});

test("queue consumer executes fixed five handlers and checkpoints every stage", async () => {
  const { env, sent } = runtime();
  await enqueueParol6Workflow(env, request);
  const completed = [];
  const handlers = Object.fromEntries(
    ["research", "extraction", "evidence", "rights", "review"].map(step => [
      step, async () => { completed.push(step); return { status: "passed", summary: step }; },
    ]),
  );
  const queue = createParol6QueueHandler({ handlers, sourceGate, now: () => 200 });
  const message = {
    body: sent[0], acked: false, retried: false,
    ack() { this.acked = true; }, retry() { this.retried = true; },
  };
  await queue({ messages: [message] }, env);
  assert.deepEqual(completed, ["research", "extraction", "evidence", "rights", "review"]);
  assert.equal(message.acked, true);
  assert.equal(message.retried, false);
  const response = await env.ROBO_SPIDER_LEDGER.get("job:" + request.jobId).fetch(
    new Request("https://ledger.internal/job/parol6-get", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jobId: request.jobId, userId: principal.userId, threadId: principal.threadId }),
    }),
  );
  const status = await response.json();
  assert.equal(status.state.status, "completed");
  assert.deepEqual(status.state.completedSteps, completed);
});

test("queue consumer stops at unresolved rights and never executes review", async () => {
  const { env, sent } = runtime();
  await enqueueParol6Workflow(env, request);
  const completed = [];
  const handlers = {
    research: async () => { completed.push("research"); return { status: "passed" }; },
    extraction: async () => { completed.push("extraction"); return { status: "passed" }; },
    evidence: async () => { completed.push("evidence"); return { status: "passed" }; },
    rights: async () => { completed.push("rights"); return { status: "needs_verification", reasonCode: "RIGHTS_UNRESOLVED" }; },
    review: async () => { completed.push("review"); return { status: "passed" }; },
  };
  const queue = createParol6QueueHandler({ handlers, sourceGate, now: () => 200 });
  const message = { body: sent[0], acked: false, ack() { this.acked = true; }, retry() {} };
  await queue({ messages: [message] }, env);
  assert.deepEqual(completed, ["research", "extraction", "evidence", "rights"]);
  assert.equal(message.acked, true);
});

test("queue message cannot choose arbitrary handler or workflow", async () => {
  const { env } = runtime();
  const queue = createParol6QueueHandler({
    sourceGate,
    handlers: Object.fromEntries(["research", "extraction", "evidence", "rights", "review"].map(step => [step, async () => ({ status: "passed" })])),
    now: () => 200,
  });
  const message = { body: { schemaVersion: 1, kind: "parol6_workflow", workflowId: "attacker-workflow",
    jobId: request.jobId, sourceId: request.sourceId, idempotencyKey: request.idempotencyKey, queuedAt: 100 },
    acked: false, ack() { this.acked = true; }, retry() { throw new Error("invalid message should be acked"); } };
  await queue({ messages: [message] }, env);
  assert.equal(message.acked, true);
});

test("Cloudflare dispatcher matches DeerFlow service contract and returns owner-scoped status", async () => {
  const { env, sent } = runtime();
  const dispatcher = createParol6CloudflareDispatcher({ env, sourceGate, now: () => 100 });
  const queued = await dispatcher.enqueueIdempotent({
    jobId: request.jobId, sourceId: request.sourceId,
    idempotencyKey: request.idempotencyKey, workflowId: "parol6-document-v1",
    principal,
  });
  assert.equal(queued.ok, true);
  assert.equal(sent.length, 1);
  const status = await dispatcher.getStatus({ jobId: request.jobId, principal });
  assert.equal(status.ok, true);
  assert.equal(status.status, "queued");
  const denied = await dispatcher.getStatus({
    jobId: request.jobId,
    principal: { authenticated: true, userId: "other-user", threadId: "other-thread" },
  });
  assert.equal(denied.code, "JOB_NOT_FOUND");
});

test("queue consumer rechecks PROCESS permission before each stage and quarantines revoked access", async () => {
  const { env, sent } = runtime();
  await enqueueParol6Workflow(env, request);
  const completed = [];
  let checks = 0;
  const revokingGate = {
    async assertProcessAllowed({ sourceId, principal: actor }) {
      assert.equal(actor?.authenticated, true);
      checks++;
      return checks === 1 ? { ok: true, sourceId } : { ok: false };
    },
  };
  const handlers = Object.fromEntries(
    ["research", "extraction", "evidence", "rights", "review"].map(step => [
      step, async () => { completed.push(step); return { status: "passed" }; },
    ]),
  );
  const queue = createParol6QueueHandler({ handlers, sourceGate: revokingGate, now: () => 200 });
  const message = { body: sent[0], acked: false, retried: false,
    ack() { this.acked = true; }, retry() { this.retried = true; } };
  await queue({ messages: [message] }, env);
  assert.deepEqual(completed, ["research"]);
  assert.equal(checks, 2);
  assert.equal(message.acked, true);
  assert.equal(message.retried, false);
  const response = await env.ROBO_SPIDER_LEDGER.get("job:" + request.jobId).fetch(
    new Request("https://ledger.internal/job/parol6-get", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jobId: request.jobId, userId: principal.userId, threadId: principal.threadId }),
    }),
  );
  const status = await response.json();
  assert.equal(status.state.status, "needs_review");
  assert.equal(status.state.outcome.reasonCode, "PROCESS_NOT_AUTHORIZED");
});

test("global idempotency index blocks one request key from creating a second job ID", async () => {
  const { env, sent } = runtime();
  const first = await enqueueParol6Workflow(env, request);
  const conflict = await enqueueParol6Workflow(env, {
    ...request, jobId: "parol6-queue-job-002",
  });
  assert.equal(first.ok, true);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, "PAROL6_IDEMPOTENCY_KEY_CONFLICT");
  assert.equal(conflict.retryable, false);
  assert.equal(sent.length, 1);
  const secondJob = await env.ROBO_SPIDER_LEDGER.get("job:parol6-queue-job-002").fetch(
    new Request("https://ledger.internal/job/parol6-worker-get", {
      method: "POST", body: JSON.stringify({ jobId: "parol6-queue-job-002" }),
    }),
  );
  assert.equal(secondJob.status, 404);
});

test("DeerFlow service composition submits and reads status through existing DO and Queue", async () => {
  const { env, sent } = runtime();
  const services = createParol6CloudflareServices({ env, sourceGate, now: () => Date.parse("2026-12-23T12:00:00.000Z") });
  const submitted = await services.submit({
    jobId: "parol6-service-job-001", sourceId: request.sourceId,
    idempotencyKey: "df-service-request-001", principal,
  });
  assert.equal(submitted.ok, true);
  assert.equal(submitted.status, "queued");
  assert.equal(sent.length, 1);
  const status = await services.getStatus({
    jobId: "parol6-service-job-001", principal,
  });
  assert.equal(status.ok, true);
  assert.equal(status.status, "queued");
  const denied = await services.getStatus({
    jobId: "parol6-service-job-001",
    principal: { authenticated: true, userId: "user-b", threadId: "thread-b" },
  });
  assert.equal(denied.code, "JOB_NOT_FOUND");
});


test("queue passes bounded artifact references to the next stage and checkpoints them", async () => {
  const { env, sent } = runtime();
  await enqueueParol6Workflow(env, request);
  const seen = [];
  const steps = ["research", "extraction", "evidence", "rights", "review"];
  const handlers = Object.fromEntries(steps.map(step => [step, async ({ priorResults }) => {
    seen.push({ step, priorResults: structuredClone(priorResults) });
    const sha256 = "a".repeat(64);
    return { status: "passed", summary: step, artifactRef: {
      key: "parol6/" + request.jobId + "/" + step + "/" + sha256 + ".json",
      sha256, contentType: "application/json", byteSize: 42,
    } };
  }]));
  const queue = createParol6QueueHandler({ handlers, sourceGate, now: () => 200 });
  const message = { body: sent[0], acked: false, ack() { this.acked = true; }, retry() { throw new Error("unexpected retry"); } };
  await queue({ messages: [message] }, env);
  assert.equal(message.acked, true);
  assert.equal(seen[1].priorResults.research.artifactRef.key,
    "parol6/" + request.jobId + "/research/" + "a".repeat(64) + ".json");
  const response = await env.ROBO_SPIDER_LEDGER.get("job:" + request.jobId).fetch(
    new Request("https://ledger.internal/job/parol6-get", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jobId: request.jobId, userId: principal.userId, threadId: principal.threadId }),
    }),
  );
  const state = (await response.json()).state;
  assert.equal(state.status, "completed");
  assert.equal(state.stepResults.review.artifactRef.byteSize, 42);
});
