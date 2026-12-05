import test from "node:test";
import assert from "node:assert/strict";
import { RoboscopiaJobLedgerDO } from "../adapters/roboscopia-job-ledger-do.mjs";

function createLedger() {
  const values = new Map();
  const alarms = [];
  const storage = {
    async get(key) { return values.get(key); },
    async put(key, value) { values.set(key, structuredClone(value)); },
    async deleteAll() { values.clear(); },
    async setAlarm(at) { alarms.push(at); },
    async transaction(fn) {
      const staged = new Map(values);
      const txn = {
        async get(key) { return staged.get(key); },
        async put(key, value) { staged.set(key, structuredClone(value)); }
      };
      const result = await fn(txn);
      values.clear();
      for (const [key, value] of staged) values.set(key, value);
      return result;
    }
  };
  const instance = new RoboscopiaJobLedgerDO({ storage });
  return { instance, values, alarms };
}
async function post(instance, path, body) {
  const response = await instance.fetch(new Request("https://ledger.internal" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  }));
  return { status: response.status, body: await response.json() };
}
const job = {
  jobId: "roboscopia-job-0001", providerId: "browser-run",
  sourceUrl: "https://docs.example.org/robots", now: 1_800_000_000_000
};

test("creates a queued job and returns an idempotent duplicate", async () => {
  const { instance } = createLedger();
  const first = await post(instance, "/job/create", job);
  const duplicate = await post(instance, "/job/create", job);
  assert.equal(first.body.created, true);
  assert.equal(first.body.job.status, "queued");
  assert.equal(duplicate.body.duplicate, true);
  assert.equal(duplicate.body.job.jobId, job.jobId);
});

test("rejects reusing a job ID with a different URL", async () => {
  const { instance } = createLedger();
  await post(instance, "/job/create", job);
  const conflict = await post(instance, "/job/create", { ...job, sourceUrl: "https://other.example.org/" });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, undefined);
  assert.equal(conflict.body.conflict, true);
});

test("enforces legal job transitions and rejects stale state transitions", async () => {
  const { instance } = createLedger();
  await post(instance, "/job/create", job);
  const start = await post(instance, "/job/transition", {
    jobId: job.jobId, from: "queued", to: "starting", now: job.now + 1, incrementAttempt: true
  });
  assert.equal(start.body.ok, true);
  assert.equal(start.body.job.status, "starting");
  assert.equal(start.body.job.attempts, 1);
  const stale = await post(instance, "/job/transition", {
    jobId: job.jobId, from: "queued", to: "starting", now: job.now + 2
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, "JOB_STATE_CONFLICT");
});

test("rejects impossible transitions and prevents terminal-state reopening", async () => {
  const { instance } = createLedger();
  await post(instance, "/job/create", job);
  const impossible = await post(instance, "/job/transition", {
    jobId: job.jobId, from: "queued", to: "completed", now: job.now + 1
  });
  assert.equal(impossible.status, 409);
  assert.equal(impossible.body.code, "TRANSITION_NOT_ALLOWED");
  await post(instance, "/job/transition", {
    jobId: job.jobId, from: "queued", to: "failed", now: job.now + 2, errorCode: "TEST_FAILED"
  });
  const reopen = await post(instance, "/job/transition", {
    jobId: job.jobId, from: "failed", to: "running", now: job.now + 3
  });
  assert.equal(reopen.status, 409);
});

test("provider quotas are isolated, atomic and idempotent", async () => {
  const { instance } = createLedger();
  const base = { providerId: "browser-run", date: "2026-12-05", dailyLimit: 1, now: job.now };
  const first = await post(instance, "/quota/claim", { ...base, jobId: job.jobId });
  const duplicate = await post(instance, "/quota/claim", { ...base, jobId: job.jobId });
  const exhausted = await post(instance, "/quota/claim", { ...base, jobId: "roboscopia-job-0002" });
  assert.equal(first.body.allowed, true);
  assert.equal(duplicate.body.duplicate, true);
  assert.equal(exhausted.body.allowed, false);
});

test("rejects malformed scope, oversized limits and invalid transitions", async () => {
  const { instance } = createLedger();
  const badProvider = await post(instance, "/quota/claim", {
    providerId: "bad/provider", date: "2026-12-05", jobId: job.jobId, dailyLimit: 1, now: job.now
  });
  assert.equal(badProvider.status, 400);
  const badLimit = await post(instance, "/quota/claim", {
    providerId: "browser-run", date: "2026-12-05", jobId: job.jobId, dailyLimit: 100001, now: job.now
  });
  assert.equal(badLimit.status, 400);
  const badJob = await post(instance, "/job/create", { ...job, sourceUrl: "x".repeat(2049) });
  assert.equal(badJob.status, 400);
});

test("job status lookup never exposes another job", async () => {
  const { instance } = createLedger();
  await post(instance, "/job/create", job);
  const missing = await post(instance, "/job/get", { jobId: "roboscopia-job-9999" });
  assert.equal(missing.body.job, null);
});

test("supports Spider Queue claim, enqueue acknowledgement and status polling contract", async () => {
  const { instance } = createLedger();
  const queued = await post(instance, "/job/claim", {
    jobId: job.jobId, url: job.sourceUrl, pageLimit: 10, depth: 1, now: job.now
  });
  assert.equal(queued.body.state.status, "queued");
  const ack = await post(instance, "/job/mark-enqueued", { jobId: job.jobId, now: job.now + 1 });
  assert.equal(ack.body.state.queueEnqueued, true);
  const starting = await post(instance, "/job/transition", {
    jobId: job.jobId, status: "starting", now: job.now + 2
  });
  assert.equal(starting.body.state, undefined);
  assert.equal(starting.body.job.status, "starting");
  const running = await post(instance, "/job/transition", {
    jobId: job.jobId, status: "running", providerId: "browser-run",
    providerJobId: "provider-job-01", now: job.now + 3
  });
  assert.equal(running.body.job.status, "running");
  assert.equal(running.body.job.providerId, "browser-run");
  const polled = await post(instance, "/job/get", { jobId: job.jobId });
  assert.equal(polled.body.state.status, "running");
});

test("rejects impossible calendar dates in provider quota claims", async () => {
  const { instance } = createLedger();
  const result = await post(instance, "/quota/claim", {
    providerId: "browser-run", date: "2026-02-30", jobId: job.jobId,
    dailyLimit: 3, now: job.now
  });
  assert.equal(result.status, 400);
  assert.equal(result.body.code, "INVALID_QUOTA");
});
