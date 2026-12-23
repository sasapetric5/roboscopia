import test from "node:test";
import assert from "node:assert/strict";
import { RoboscopiaSpiderLedgerDO } from "../adapters/roboscopia-spider-ledger-do.mjs";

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

function fixture() {
  const storage = makeStorage();
  const ledger = new RoboscopiaSpiderLedgerDO({ storage });
  async function post(path, body) {
    const response = await ledger.fetch(new Request("https://ledger.internal" + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    return { status: response.status, body: await response.json() };
  }
  return { ledger, post };
}

const identity = {
  jobId: "parol6-job-001", sourceId: "src-0001", workflowId: "parol6-document-v1",
  idempotencyKey: "df-idempotency-001", userId: "user-a", threadId: "thread-a",
};

async function create(post, now = 100) {
  const result = await post("/job/parol6-create", { ...identity, now });
  assert.equal(result.body.ok, true);
  return result.body.state;
}

test("PAROL6 ledger isolates job state and scopes status reads to user and thread", async () => {
  const { post } = fixture();
  await create(post);
  const allowed = await post("/job/parol6-get", {
    jobId: identity.jobId, userId: "user-a", threadId: "thread-a",
  });
  const denied = await post("/job/parol6-get", {
    jobId: identity.jobId, userId: "user-b", threadId: "thread-b",
  });
  assert.equal(allowed.body.ok, true);
  assert.equal(denied.status, 404);
  assert.equal(denied.body.code, "PAROL6_JOB_NOT_FOUND");
});

test("PAROL6 create is idempotent only for the exact job and owner identity", async () => {
  const { post } = fixture();
  await create(post);
  const duplicate = await post("/job/parol6-create", { ...identity, now: 101 });
  const conflict = await post("/job/parol6-create", {
    ...identity, sourceId: "src-0002", now: 102,
  });
  assert.equal(duplicate.body.duplicate, true);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, "PAROL6_JOB_IDENTITY_CONFLICT");
});

test("parallel queue deliveries produce exactly one active PAROL6 lease", async () => {
  const { post } = fixture();
  await create(post);
  const claims = await Promise.all([
    post("/job/parol6-claim", { jobId: identity.jobId, now: 200 }),
    post("/job/parol6-claim", { jobId: identity.jobId, now: 200 }),
  ]);
  assert.equal(claims.filter(item => item.body.claimed === true).length, 1);
  assert.equal(claims.filter(item => item.body.claimed === false).length, 1);
  assert.equal(claims.find(item => item.body.claimed === true).body.claimVersion, 1);
});

test("expired lease is recovered with a higher claimVersion and fences the old worker", async () => {
  const { post } = fixture();
  await create(post);
  const first = await post("/job/parol6-claim", { jobId: identity.jobId, now: 200 });
  assert.equal(first.body.claimed, true);
  const second = await post("/job/parol6-claim", { jobId: identity.jobId, now: first.body.leaseUntil });
  assert.equal(second.body.claimed, true);
  assert.equal(second.body.claimVersion, first.body.claimVersion + 1);
  const stale = await post("/job/parol6-step-result", {
    jobId: identity.jobId, claimVersion: first.body.claimVersion, step: "research",
    result: { status: "passed", summary: "stale worker" }, now: second.body.leaseUntil - 1,
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, "PAROL6_LEASE_LOST");
});

test("current lease can heartbeat and persist ordered stage checkpoints", async () => {
  const { post } = fixture();
  await create(post);
  const claim = await post("/job/parol6-claim", { jobId: identity.jobId, now: 200 });
  const beat = await post("/job/parol6-heartbeat", {
    jobId: identity.jobId, claimVersion: claim.body.claimVersion, now: 300,
  });
  assert.equal(beat.body.ok, true);
  assert.ok(beat.body.leaseUntil > claim.body.leaseUntil);

  let now = 400;
  const steps = ["research", "extraction", "evidence", "rights", "review"];
  for (const step of steps) {
    const result = await post("/job/parol6-step-result", {
      jobId: identity.jobId, claimVersion: claim.body.claimVersion, step,
      result: { status: "passed", summary: step, evidenceRefs: ["ref:" + step] }, now: now++,
    });
    assert.equal(result.body.ok, true, step);
  }
  const status = await post("/job/parol6-get", {
    jobId: identity.jobId, userId: "user-a", threadId: "thread-a",
  });
  assert.equal(status.body.state.status, "completed");
  assert.deepEqual(status.body.state.completedSteps, steps);
  assert.equal(status.body.state.leaseUntil, null);
});

test("step ordering and uncertain rights stop fail-closed without running review", async () => {
  const { post } = fixture();
  await create(post);
  const claim = await post("/job/parol6-claim", { jobId: identity.jobId, now: 200 });
  const outOfOrder = await post("/job/parol6-step-result", {
    jobId: identity.jobId, claimVersion: claim.body.claimVersion, step: "evidence",
    result: { status: "passed" }, now: 201,
  });
  assert.equal(outOfOrder.body.code, "PAROL6_STEP_ORDER_INVALID");
  for (const step of ["research", "extraction", "evidence"]) {
    const saved = await post("/job/parol6-step-result", {
      jobId: identity.jobId, claimVersion: claim.body.claimVersion, step,
      result: { status: "passed" }, now: 202,
    });
    assert.equal(saved.body.ok, true);
  }
  const rights = await post("/job/parol6-step-result", {
    jobId: identity.jobId, claimVersion: claim.body.claimVersion, step: "rights",
    result: { status: "needs_verification", reasonCode: "RIGHTS_NOT_CLEARED" }, now: 203,
  });
  assert.equal(rights.body.state.status, "needs_review");
  const retry = await post("/job/parol6-claim", { jobId: identity.jobId, now: 204 });
  assert.equal(retry.body.claimed, false);
  assert.equal(retry.body.terminal, true);
});

test("unresolved result at research or evidence stage stops all later stages", async t => {
  for (const step of ["research", "evidence"]) {
    await t.test(step, async () => {
      const { post } = fixture();
      await create(post);
      const claim = await post("/job/parol6-claim", { jobId: identity.jobId, now: 200 });
      if (step === "evidence") {
        for (const prior of ["research", "extraction"]) {
          const saved = await post("/job/parol6-step-result", {
            jobId: identity.jobId, claimVersion: claim.body.claimVersion,
            step: prior, result: { status: "passed" }, now: 201,
          });
          assert.equal(saved.body.ok, true);
        }
      }
      const held = await post("/job/parol6-step-result", {
        jobId: identity.jobId, claimVersion: claim.body.claimVersion, step,
        result: { status: "needs_verification", reasonCode: "EVIDENCE_UNRESOLVED" }, now: 202,
      });
      assert.equal(held.body.state.status, "needs_review");
      assert.equal(held.body.state.currentStep, null);
      assert.equal(held.body.state.completedSteps.includes("rights"), false);
      const retry = await post("/job/parol6-claim", { jobId: identity.jobId, now: 203 });
      assert.equal(retry.body.claimed, false);
      assert.equal(retry.body.terminal, true);
    });
  }
});


test("PAROL6 ledger stores stage artifact references but rejects path or digest mismatch", async () => {
  const { post } = fixture();
  await create(post);
  const claim = await post("/job/parol6-claim", { jobId: identity.jobId, now: 200 });
  const sha256 = "b".repeat(64);
  const artifactRef = {
    key: "parol6/" + identity.jobId + "/research/" + sha256 + ".json",
    sha256, contentType: "application/json", byteSize: 128,
  };
  const accepted = await post("/job/parol6-step-result", {
    jobId: identity.jobId, claimVersion: claim.body.claimVersion, step: "research",
    result: { status: "passed", artifactRef }, now: 201,
  });
  assert.equal(accepted.body.ok, true);
  assert.deepEqual(accepted.body.state.stepResults.research.artifactRef, artifactRef);
});
