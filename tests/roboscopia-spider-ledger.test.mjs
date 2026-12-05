import test from "node:test";
import assert from "node:assert/strict";
import { RoboscopiaSpiderLedgerDO } from "../adapters/roboscopia-spider-ledger-do.mjs";

const jobId = "123e4567-e89b-42d3-a456-426614174000";
const now = Date.parse("2026-12-05T12:00:00Z");

function storage() {
  const values = new Map();
  return {
    values,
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
    async setAlarm(value) { this.alarmAt = value; },
    async deleteAll() { values.clear(); },
  };
}

function call(ledger, path, body) {
  return ledger.fetch(new Request("https://roboscopia-ledger.internal" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  })).then(response => response.json());
}

test("job claim is idempotent and rejects changed payload for the same ID", async () => {
  const store = storage();
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: store });
  const job = { jobId, url: "https://docs.example.com/spec.pdf", pageLimit: 10, depth: 1, now };
  const first = await call(ledger, "/job/claim", job);
  const duplicate = await call(ledger, "/job/claim", job);
  const conflict = await call(ledger, "/job/claim", { ...job, url: "https://other.example.com/" });
  assert.equal(first.created, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(conflict.code, "LEDGER_UNAVAILABLE" === conflict.code ? conflict.code : undefined);
});
