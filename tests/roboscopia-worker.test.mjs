import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/roboscopia-worker.mjs";
import { RoboscopiaSpiderLedgerDO } from "../adapters/roboscopia-spider-ledger-do.mjs";
import { enqueueRoboscopiaCrawl, getRoboscopiaCrawlJob } from "../adapters/roboscopia-spider-queue.mjs";

const jobId = "123e4567-e89b-42d3-a456-426614174099";
// Keep the queued timestamp safely behind the Worker runtime clock to avoid a same-tick race.
const now = Date.now() - 60_000;

function namespace() {
  const objects = new Map();
  return {
    idFromName(name) { return name; },
    get(name) {
      if (!objects.has(name)) {
        const values = new Map();
        const storage = {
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
        const ledger = new RoboscopiaSpiderLedgerDO({ storage });
        objects.set(name, { async fetch(url, init) { return ledger.fetch(new Request(url, init)); } });
      }
      return objects.get(name);
    },
  };
}

test("Worker health is explicit that crawl execution is not activated", async () => {
  const response = await worker.fetch(new Request("https://worker.example/health"), {
    ROBO_SPIDER_QUEUE: {}, ROBO_SPIDER_LEDGER: {},
  });
  const health = await response.json();
  assert.equal(response.status, 200);
  assert.equal(health.service, "roboscopia-spider-worker");
  assert.equal(health.crawlExecutionEnabled, false);
  assert.equal(health.catalogMutation, false);
});

test("default Worker retries normal queue messages instead of starting an unconfigured crawler", async () => {
  let retry;
  await worker.queue({
    queue: "roboscopia-spider-jobs",
    messages: [{ attempts: 3, retry(options) { retry = options; } }],
  }, {});
  assert.deepEqual(retry, { delaySeconds: 120 });
});

test("Worker dead-letter consumer persists job state in the Roboscopia ledger", async () => {
  const env = { ROBO_SPIDER_LEDGER: namespace(), ROBO_SPIDER_QUEUE: { async send() {} } };
  await enqueueRoboscopiaCrawl(env, { url: "https://docs.example.com/worker.pdf", jobId, now });
  let acked = false;
  await worker.queue({
    queue: "roboscopia-spider-dead-letter",
    messages: [{ body: { jobId }, attempts: 1, ack() { acked = true; }, retry() { throw new Error("unexpected retry"); } }],
  }, env);
  assert.equal(acked, true);
  const job = await getRoboscopiaCrawlJob(env, jobId);
  assert.equal(job.state.status, "dead_letter");
  assert.equal(job.state.deadLetter.attempts, 5);
});
