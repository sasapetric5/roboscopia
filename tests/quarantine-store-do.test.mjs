import test from "node:test";
import assert from "node:assert/strict";
import { RoboscopiaQuarantineStoreDO } from "../worker/quarantine-store-do.mjs";

function makeStore() {
  const rows = [];
  const outbox = [];
  const sql = {
    exec(statement, ...values) {
      if (/^\s*CREATE TABLE IF NOT EXISTS quarantine_events/i.test(statement)) {
        return { toArray: () => [] };
      }
      if (/^\s*CREATE TABLE IF NOT EXISTS recheck_outbox/i.test(statement)) {
        return { toArray: () => [] };
      }
      if (/^\s*SELECT sequence, event_id, payload_json, previous_hash, event_hash, created_at/i.test(statement)) {
        return { toArray: () => rows.map(row => ({ ...row })) };
      }
      if (/^\s*SELECT job_id, payload_json, status, attempts, lease_until, created_at, delivered_at FROM recheck_outbox WHERE job_id =/i.test(statement)) {
        const row = outbox.find(item => item.job_id === values[0]);
        return { toArray: () => row ? [{ ...row }] : [] };
      }
      if (/^\\s*SELECT job_id, payload_json, status, attempts, lease_until, created_at, delivered_at FROM recheck_outbox WHERE status = 'pending'/i.test(statement)) {
        const now = values[0];
        const row = outbox.filter(item => item.status === "pending" ||
          (item.status === "leased" && item.lease_until <= now))
          .sort((left, right) => left.created_at.localeCompare(right.created_at) || left.job_id.localeCompare(right.job_id))[0];
        return { toArray: () => row ? [{ ...row }] : [] };
      }
      if (/^\\s*UPDATE recheck_outbox SET status = 'leased'/i.test(statement)) {
        const [attempts, lease_until, job_id, now] = values;
        const row = outbox.find(item => item.job_id === job_id);
        if (row && (row.status === "pending" || (row.status === "leased" && row.lease_until <= now))) {
          Object.assign(row, { status: "leased", attempts, lease_until });
        }
        return { toArray: () => [] };
      }
      if (/^\\s*UPDATE recheck_outbox SET status = 'delivered'/i.test(statement)) {
        const [delivered_at, job_id, attempts, lease_until] = values;
        const row = outbox.find(item => item.job_id === job_id && item.status === "leased" &&
          item.attempts === attempts && item.lease_until === lease_until);
        if (row) Object.assign(row, { status: "delivered", lease_until: null, delivered_at });
        return { toArray: () => [] };
      }
      if (/^\\s*UPDATE recheck_outbox SET status = 'pending'/i.test(statement)) {
        const [job_id, attempts, lease_until] = values;
        const row = outbox.find(item => item.job_id === job_id && item.status === "leased" &&
          item.attempts === attempts && item.lease_until === lease_until);
        if (row) Object.assign(row, { status: "pending", lease_until: null });
        return { toArray: () => [] };
      }
      if (/^\s*INSERT INTO recheck_outbox/i.test(statement)) {
        const [job_id, payload_json, created_at] = values;
        if (outbox.some(row => row.job_id === job_id)) throw new Error("UNIQUE constraint failed");
        outbox.push({ job_id, payload_json, status: "pending", attempts: 0, lease_until: null, created_at, delivered_at: null });
        return { toArray: () => [] };
      }
      if (/^\s*INSERT INTO quarantine_events/i.test(statement)) {
        const [sequence, event_id, payload_json, previous_hash, event_hash, created_at] = values;
        if (rows.some(row => row.event_id === event_id)) throw new Error("UNIQUE constraint failed");
        rows.push({ sequence, event_id, payload_json, previous_hash, event_hash, created_at });
        return { toArray: () => [] };
      }
      throw new Error("UNSUPPORTED_SQL_IN_TEST_DOUBLE");
    },
  };
  const ctx = {
    storage: {
      sql,
      transactionSync(callback) { return callback(); },
    },
  };
  return { instance: new RoboscopiaQuarantineStoreDO(ctx), rows, outbox };
}

async function call(instance, path, body, method = "POST") {
  return instance.fetch(new Request("https://quarantine.test" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
}

test("quarantine Durable Object appends events and verifies the complete hash chain", async () => {
  const { instance } = makeStore();
  const first = await call(instance, "/events/append", {
    eventId: "candidate:decision-1",
    payload: { event: "candidate_quarantined", candidateId: "robot-a" },
  });
  assert.equal(first.status, 200);
  const firstResult = await first.json();
  assert.equal(firstResult.ok, true);
  assert.equal(firstResult.duplicate, false);

  const second = await call(instance, "/events/append", {
    eventId: "owner:decision-1",
    payload: { event: "owner_quarantine_decision", action: "keep_quarantined" },
  });
  assert.equal(second.status, 200);

  const listed = await call(instance, "/events/list", {});
  const result = await listed.json();
  assert.equal(listed.status, 200);
  assert.equal(result.ok, true);
  assert.equal(result.events.length, 2);
  assert.equal(result.events[0].sequence, 1);
  assert.equal(result.events[1].sequence, 2);
  assert.equal(result.events[1].eventHash.length, 64);
});

test("quarantine Durable Object accepts identical event retries but rejects event ID conflicts", async () => {
  const { instance } = makeStore();
  const input = { eventId: "candidate:decision-2", payload: { event: "candidate_quarantined" } };
  const initial = await call(instance, "/events/append", input);
  assert.equal(initial.status, 200);

  const duplicate = await call(instance, "/events/append", input);
  const duplicateResult = await duplicate.json();
  assert.equal(duplicate.status, 200);
  assert.equal(duplicateResult.duplicate, true);

  const conflict = await call(instance, "/events/append", {
    ...input, payload: { event: "different_event" },
  });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "EVENT_ID_CONFLICT");
});

test("quarantine Durable Object fails closed when a stored event breaks the hash chain", async () => {
  const { instance, rows } = makeStore();
  const appended = await call(instance, "/events/append", {
    eventId: "candidate:decision-3",
    payload: { event: "candidate_quarantined", candidateId: "robot-b" },
  });
  assert.equal(appended.status, 200);
  rows[0].payload_json = JSON.stringify({ event: "tampered", candidateId: "robot-b" });

  const listed = await call(instance, "/events/list", {});
  assert.equal(listed.status, 503);
  assert.equal((await listed.json()).code, "AUDIT_CHAIN_INVALID");
});

test("quarantine Durable Object rejects malformed events and unsupported routes", async () => {
  const { instance } = makeStore();
  const malformed = await call(instance, "/events/append", {
    eventId: "invalid id",
    payload: { event: "candidate_quarantined" },
  });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).code, "INVALID_EVENT");

  const missing = await call(instance, "/unknown", {});
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, "NOT_FOUND");

  const method = await call(instance, "/events/list", undefined, "GET");
  assert.equal(method.status, 405);
});


test("owner decision and recheck outbox entry are committed atomically and idempotently", async () => {
  const { instance, rows, outbox } = makeStore();
  await call(instance, "/events/append", {
    eventId: "candidate:decision-atomic",
    payload: {
      event: "candidate_quarantined", candidateId: "robot-atomic",
      decisionId: "decision-atomic", releaseEligible: true,
      quarantineClass: "reviewable", gates: [
        { name: "publication_rights", status: "passed" },
        { name: "media_rights", status: "passed" },
      ],
    },
  });
  const payload = {
    event: "owner_quarantine_decision", candidateId: "robot-atomic",
    decisionId: "decision-atomic", action: "request_automated_recheck",
    owner: "owner@example.com", note: "Recheck source evidence",
    publicationApproval: false, catalogMutation: false,
  };
  const first = await call(instance, "/owner/decision", {
    eventId: "owner:decision-atomic", payload, enqueueRecheck: true,
  });
  const firstResult = await first.json();
  assert.equal(first.status, 200);
  assert.equal(firstResult.recheckStatus, "pending");
  assert.equal(firstResult.jobId, "decision-atomic");
  assert.equal(rows.length, 2);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].status, "pending");

  const retry = await call(instance, "/owner/decision", {
    eventId: "owner:decision-atomic", payload, enqueueRecheck: true,
  });
  const retryResult = await retry.json();
  assert.equal(retry.status, 200);
  assert.equal(retryResult.duplicate, true);
  assert.equal(outbox.length, 1);
  assert.equal(rows.length, 2);

  const status = await call(instance, "/outbox/get", { jobId: "decision-atomic" });
  const statusResult = await status.json();
  assert.equal(statusResult.found, true);
  assert.equal(statusResult.job.status, "pending");
  assert.equal(statusResult.job.payload.jobType, "quarantine_candidate_recheck");
});

test("owner decision cannot create an outbox task for another action", async () => {
  const { instance, outbox } = makeStore();
  const response = await call(instance, "/owner/decision", {
    eventId: "owner:decision-keep",
    payload: { event: "owner_quarantine_decision", decisionId: "decision-keep", action: "keep_quarantined" },
    enqueueRecheck: true,
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "INVALID_OWNER_DECISION");
  assert.equal(outbox.length, 0);
});


test("outbox claims pending work and rejects stale completion after lease expiry and reclaim", async () => {
  const { instance, outbox } = makeStore();
  outbox.push({ job_id: "job-fence", payload_json: JSON.stringify({ jobType: "quarantine_candidate_recheck" }),
    status: "pending", attempts: 0, lease_until: null, created_at: "2026-01-01T00:00:00.000Z", delivered_at: null });
  const first = await call(instance, "/outbox/claim", { now: 1_000, leaseMs: 1_000 });
  const firstJob = (await first.json()).job;
  assert.equal(first.status, 200);
  assert.equal(firstJob.attempts, 1);
  assert.equal(firstJob.leaseUntil, 2_000);

  const busy = await call(instance, "/outbox/claim", { now: 1_500, leaseMs: 1_000 });
  assert.equal((await busy.json()).claimed, false);

  const reclaimed = await call(instance, "/outbox/claim", { now: 2_000, leaseMs: 1_000 });
  const secondJob = (await reclaimed.json()).job;
  assert.equal(secondJob.attempts, 2);
  assert.equal(secondJob.leaseUntil, 3_000);

  const stale = await call(instance, "/outbox/complete", {
    jobId: firstJob.jobId, attempts: firstJob.attempts, leaseUntil: firstJob.leaseUntil, now: 2_100,
  });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "STALE_OR_EXPIRED_LEASE");
  assert.equal(outbox[0].status, "leased");

  const completed = await call(instance, "/outbox/complete", {
    jobId: secondJob.jobId, attempts: secondJob.attempts, leaseUntil: secondJob.leaseUntil, now: 2_500,
  });
  assert.equal(completed.status, 200);
  assert.equal(outbox[0].status, "delivered");
  assert.ok(outbox[0].delivered_at);
});

test("outbox release returns a current lease to pending and rejects expired leases", async () => {
  const { instance, outbox } = makeStore();
  outbox.push({ job_id: "job-release", payload_json: "{}", status: "pending", attempts: 0,
    lease_until: null, created_at: "2026-01-01T00:00:00.000Z", delivered_at: null });
  const claim = await call(instance, "/outbox/claim", { now: 5_000, leaseMs: 2_000 });
  const job = (await claim.json()).job;
  const expired = await call(instance, "/outbox/release", {
    jobId: job.jobId, attempts: job.attempts, leaseUntil: job.leaseUntil, now: job.leaseUntil,
  });
  assert.equal(expired.status, 409);

  const claimAgain = await call(instance, "/outbox/claim", { now: 7_000, leaseMs: 2_000 });
  const current = (await claimAgain.json()).job;
  const released = await call(instance, "/outbox/release", {
    jobId: current.jobId, attempts: current.attempts, leaseUntil: current.leaseUntil, now: 7_500,
  });
  assert.equal(released.status, 200);
  assert.equal(outbox[0].status, "pending");
  assert.equal(outbox[0].lease_until, null);
});
