import test from "node:test";
import assert from "node:assert/strict";
import { RoboscopiaQuarantineStoreDO } from "../worker/quarantine-store-do.mjs";

function makeStore() {
  const rows = [];
  const sql = {
    exec(statement, ...values) {
      if (/^\s*CREATE TABLE IF NOT EXISTS quarantine_events/i.test(statement)) {
        return { toArray: () => [] };
      }
      if (/^\s*SELECT sequence, event_id, payload_json, previous_hash, event_hash, created_at/i.test(statement)) {
        return { toArray: () => rows.map(row => ({ ...row })) };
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
  return { instance: new RoboscopiaQuarantineStoreDO(ctx), rows };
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
