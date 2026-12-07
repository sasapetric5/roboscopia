import test from "node:test";
import assert from "node:assert/strict";
import { RoboscopiaSpiderLedgerDO } from "../adapters/roboscopia-spider-ledger-do.mjs";
import { enqueueRoboscopiaCrawl, getRoboscopiaCrawlJob, createRoboscopiaSpiderQueueHandler, createRoboscopiaDeadLetterHandler, recoverRoboscopiaCrawlJob, getRoboscopiaRetryDelaySeconds } from "../adapters/roboscopia-spider-queue.mjs";

const jobId = "123e4567-e89b-42d3-a456-426614174010";
const now = () => Date.parse("2026-12-05T12:00:00Z");

function makeStorage() {
  const values = new Map();
  return {
    async get(key) { return values.get(key); },
    async transaction(fn) {
      const staged = new Map(values);
      const result = await fn({
        async get(key) { return staged.get(key); },
        async put(key, value) { staged.set(key, structuredClone(value)); },
      });
      values.clear();
      for (const [key, value] of staged) values.set(key, value);
      return result;
    },
    async setAlarm() {},
    async deleteAll() { values.clear(); },
  };
}

function namespace() {
  const objects = new Map();
  return {
    idFromName(name) { return name; },
    get(name) {
      if (!objects.has(name)) {
        const ledger = new RoboscopiaSpiderLedgerDO({ storage: makeStorage() });
        objects.set(name, { async fetch(url, init) { return ledger.fetch(new Request(url, init)); } });
      }
      return objects.get(name);
    },
  };
}

function queueMessage(body) {
  const calls = [];
  return { body, calls, ack() { calls.push("ack"); }, retry(options) { calls.push({ retry: options }); } };
}

test("producer validates, claims once and enqueues a Roboscopia-owned job", async () => {
  const sent = [];
  const env = {
    ROBO_SPIDER_LEDGER: namespace(),
    ROBO_SPIDER_QUEUE: { async send(body) { sent.push(body); } },
  };
  const request = { url: "https://docs.example.com/manual.pdf?session=secret#page=1", jobId, pageLimit: 10, depth: 1, now: now() };
  const first = await enqueueRoboscopiaCrawl(env, request);
  const duplicate = await enqueueRoboscopiaCrawl(env, request);
  assert.equal(first.ok, true);
  assert.equal(first.status, "queued");
  assert.equal(duplicate.duplicate, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://docs.example.com/manual.pdf");
  const read = await getRoboscopiaCrawlJob(env, jobId);
  assert.equal(read.state.status, "queued");
});

test("producer can recover a queue send failure without duplicating successful enqueue", async () => {
  let attempts = 0;
  const env = {
    ROBO_SPIDER_LEDGER: namespace(),
    ROBO_SPIDER_QUEUE: { async send() { attempts++; if (attempts === 1) throw new Error("temporary queue outage"); } },
  };
  const request = { url: "https://docs.example.com/spec.pdf", jobId, now: now() };
  const failed = await enqueueRoboscopiaCrawl(env, request);
  const recovered = await enqueueRoboscopiaCrawl(env, request);
  const duplicate = await enqueueRoboscopiaCrawl(env, request);
  assert.equal(failed.ok, false);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.requeued, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(attempts, 2);
});

test("producer rejects unsafe URLs and missing Roboscopia bindings", async () => {
  const env = { ROBO_SPIDER_LEDGER: namespace(), ROBO_SPIDER_QUEUE: { async send() {} } };
  assert.equal((await enqueueRoboscopiaCrawl(env, { url: "http://127.0.0.1", jobId })).code, "CRAWL_URL_REJECTED");
  assert.equal((await enqueueRoboscopiaCrawl({}, { url: "https://docs.example.com", jobId })).code, "ROBO_SPIDER_QUEUE_UNAVAILABLE");
});

test("consumer fails closed when Source Registry rights authorization is denied", async () => {
  const env = { ROBO_SPIDER_LEDGER: namespace() };
  const stub = env.ROBO_SPIDER_LEDGER.get(env.ROBO_SPIDER_LEDGER.idFromName("job:" + jobId));
  await stub.fetch("https://ledger.internal/job/claim", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobId, url: "https://docs.example.com/", pageLimit: 5, depth: 1, now: now() }),
  });
  const message = queueMessage({ schemaVersion: 1, kind: "start", jobId, url: "https://docs.example.com/", pageLimit: 5, depth: 1, queuedAt: now() });
  const handler = createRoboscopiaSpiderQueueHandler({
    providers: [{ id: "test-provider", enabled: true, dailyLimit: 2, adapter: { async startCrawl() { throw new Error("must not run"); } } }],
    authorizeSource: async () => ({ allowed: false }),
    now: () => now() + 2,
  });
  await handler({ messages: [message] }, env);
  assert.deepEqual(message.calls, ["ack"]);
  const read = await getRoboscopiaCrawlJob(env, jobId);
  assert.equal(read.state.status, "failed");
  assert.equal(read.state.errorCode, "SOURCE_RIGHTS_OR_AUTHORITY_NOT_CLEARED");
});

test("consumer starts only after authorization and records provider job", async () => {
  const env = { ROBO_SPIDER_LEDGER: namespace() };
  const stub = env.ROBO_SPIDER_LEDGER.get(env.ROBO_SPIDER_LEDGER.idFromName("job:" + jobId));
  await stub.fetch("https://ledger.internal/job/claim", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobId, url: "https://docs.example.com/", pageLimit: 5, depth: 1, now: now() }),
  });
  const message = queueMessage({ schemaVersion: 1, kind: "start", jobId, url: "https://docs.example.com/", pageLimit: 5, depth: 1, queuedAt: now() });
  let starts = 0;
  const handler = createRoboscopiaSpiderQueueHandler({
    providers: [{ id: "test-provider", enabled: true, dailyLimit: 2, adapter: { async startCrawl() { starts++; return { ok: true, jobId: "provider-job-1" }; } } }],
    authorizeSource: async () => ({ allowed: true, sourceId: "src-test" }),
    now,
  });
  await handler({ messages: [message] }, env);
  assert.deepEqual(message.calls, ["ack"]);
  assert.equal(starts, 1);
  const read = await getRoboscopiaCrawlJob(env, jobId);
  assert.equal(read.state.status, "running");
  assert.equal(read.state.providerId, "test-provider");
  assert.equal(read.state.providerJobId, "provider-job-1");
});

test("redelivery after an ambiguous start never starts a second provider crawl", async () => {
  const env = { ROBO_SPIDER_LEDGER: namespace() };
  const stub = env.ROBO_SPIDER_LEDGER.get(env.ROBO_SPIDER_LEDGER.idFromName("job:" + jobId));
  await stub.fetch("https://ledger.internal/job/claim", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobId, url: "https://docs.example.com/", pageLimit: 5, depth: 1, now: now() }),
  });
  await stub.fetch("https://ledger.internal/job/transition", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobId, status: "starting", now: now() + 1 }),
  });
  const message = queueMessage({ schemaVersion: 1, kind: "start", jobId, url: "https://docs.example.com/", pageLimit: 5, depth: 1, queuedAt: now() });
  let starts = 0;
  const handler = createRoboscopiaSpiderQueueHandler({
    providers: [{ id: "test-provider", enabled: true, dailyLimit: 2, adapter: { async startCrawl() { starts++; return { ok: true, jobId: "duplicate" }; } } }],
    authorizeSource: async () => ({ allowed: true, sourceId: "src-test" }),
    // The ledger was advanced to now()+1 above; recovery must use a later timestamp.
    now: () => now() + 2,
  });
  await handler({ messages: [message] }, env);
  assert.equal(starts, 0);
  assert.deepEqual(message.calls, ["ack"]);
  const read = await getRoboscopiaCrawlJob(env, jobId);
  assert.equal(read.state.status, "start_unknown");
});


test("ledger rejects unsafe URLs even when called without the queue producer", async () => {
  const unsafeUrls = [
    "http://docs.example.com/",
    "https://127.0.0.1/",
    "https://192.168.1.10/private",
    "https://docs.example.com:8443/manual",
    "https://user:pass@docs.example.com/",
    "https://docs.example.com/path?token=secret",
  ];
  for (const url of unsafeUrls) {
    const env = { ROBO_SPIDER_LEDGER: namespace() };
    const stub = env.ROBO_SPIDER_LEDGER.get(env.ROBO_SPIDER_LEDGER.idFromName("job:" + jobId));
    const response = await stub.fetch("https://ledger.internal/job/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId, url, pageLimit: 5, depth: 1, now: now() }),
    });
    assert.equal(response.status, 400, url);
    assert.equal((await response.json()).code, "INVALID_JOB", url);
  }
});


test("retry delay grows exponentially and remains capped", () => {
  assert.equal(getRoboscopiaRetryDelaySeconds(1), 30);
  assert.equal(getRoboscopiaRetryDelaySeconds(2), 60);
  assert.equal(getRoboscopiaRetryDelaySeconds(3), 120);
  assert.equal(getRoboscopiaRetryDelaySeconds(5), 480);
  assert.equal(getRoboscopiaRetryDelaySeconds(9), 900);
  assert.equal(getRoboscopiaRetryDelaySeconds(0), 30);
});

test("recovery re-enqueues only a queued job whose queue send was not confirmed", async () => {
  let sends = 0;
  const env = {
    ROBO_SPIDER_LEDGER: namespace(),
    ROBO_SPIDER_QUEUE: { async send() { sends++; if (sends === 1) throw new Error("queue unavailable"); } },
  };
  const request = { url: "https://docs.example.com/recovery.pdf", jobId, now: now() };
  const first = await enqueueRoboscopiaCrawl(env, request);
  assert.equal(first.ok, false);
  const recovered = await recoverRoboscopiaCrawlJob(env, jobId, { now: now() + 1 });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.requeued, true);
  assert.equal(sends, 2);
  const duplicate = await recoverRoboscopiaCrawlJob(env, jobId, { now: now() + 2 });
  assert.equal(duplicate.restartAllowed, false);
  assert.equal(sends, 2);
});

test("recovery converts an interrupted starting state to start_unknown without a second crawl", async () => {
  const env = { ROBO_SPIDER_LEDGER: namespace(), ROBO_SPIDER_QUEUE: { async send() { throw new Error("must not enqueue"); } } };
  const stub = env.ROBO_SPIDER_LEDGER.get(env.ROBO_SPIDER_LEDGER.idFromName("job:" + jobId));
  await stub.fetch("https://ledger.internal/job/claim", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobId, url: "https://docs.example.com/", pageLimit: 5, depth: 1, now: now() }),
  });
  await stub.fetch("https://ledger.internal/job/transition", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobId, status: "starting", now: now() + 1 }),
  });
  const recovered = await recoverRoboscopiaCrawlJob(env, jobId, { now: now() + 2 });
  assert.equal(recovered.status, "start_unknown");
  assert.equal(recovered.restartAllowed, false);
  assert.equal((await getRoboscopiaCrawlJob(env, jobId)).state.status, "start_unknown");
});

test("dead-letter consumer persists a bounded audit envelope and acknowledges", async () => {
  const env = { ROBO_SPIDER_LEDGER: namespace(), ROBO_SPIDER_QUEUE: { async send() {} } };
  await enqueueRoboscopiaCrawl(env, { url: "https://docs.example.com/dead.pdf", jobId, now: now() });
  const message = queueMessage({ jobId });
  message.attempts = 5;
  const handler = createRoboscopiaDeadLetterHandler({ now: () => now() + 10 });
  await handler({ messages: [message] }, env);
  assert.deepEqual(message.calls, ["ack"]);
  const state = (await getRoboscopiaCrawlJob(env, jobId)).state;
  assert.equal(state.status, "dead_letter");
  assert.equal(state.deadLetter.attempts, 5);
  assert.equal(state.deadLetter.errorCode, "QUEUE_RETRY_LIMIT_EXCEEDED");
});
