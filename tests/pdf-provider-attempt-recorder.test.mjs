import test from "node:test";
import assert from "node:assert/strict";
import { RoboscopiaSpiderLedgerDO } from "../adapters/roboscopia-spider-ledger-do.mjs";
import { createPdfProviderAttemptRecorder } from "../ai/pdf-provider-attempt-recorder.mjs";

const record = {
  attemptId: "batch-42:p1-2:1", batchId: "batch-42:p1-2",
  documentId: "doc-0042", sourceId: "src-0001", documentSha256: "a".repeat(64),
  attemptNumber: 1, credentialId: "gemini-1", providerId: "gemini",
  quotaGroup: "gemini-account", quotaReserved: true, remainingRequests: 2,
  status: "provider_request_blocked", category: "timeout", retryable: true,
  credentialMustPause: false,
};
const now = Date.parse("2026-12-21T08:00:00Z");

function makeLedger() {
  const values = new Map();
  let tail = Promise.resolve();
  const storage = {
    async get(key) { return values.get(key); },
    async transaction(fn) {
      let release;
      const previous = tail;
      tail = new Promise(resolve => { release = resolve; });
      await previous;
      try {
        const staged = new Map(values);
        const result = await fn({
          async get(key) { return staged.get(key); },
          async put(key, value) { staged.set(key, structuredClone(value)); },
        });
        values.clear();
        for (const [key, value] of staged) values.set(key, value);
        return result;
      } finally { release(); }
    },
    async setAlarm() {},
    async deleteAll() { values.clear(); },
  };
  return new RoboscopiaSpiderLedgerDO({ storage });
}
function call(ledger, body) {
  return ledger.fetch(new Request("https://ledger.internal/pdf/provider-attempt", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  })).then(async response => ({ status: response.status, ...(await response.json()) }));
}

test("attempt receipt persists per PDF batch and exact replay is idempotent", async () => {
  const ledger = makeLedger();
  const first = await call(ledger, { ...record, recordedAt: now });
  const replay = await call(ledger, { ...record, recordedAt: now });
  assert.equal(first.status, 200);
  assert.equal(first.duplicate, false);
  assert.equal(replay.duplicate, true);
  assert.equal(replay.record.documentSha256, "a".repeat(64));
});

test("concurrent identical writes create one durable attempt", async () => {
  const ledger = makeLedger();
  const results = await Promise.all(Array.from({ length: 8 }, () =>
    call(ledger, { ...record, recordedAt: now })));
  assert.equal(results.filter(item => item.duplicate === false).length, 1);
  assert.equal(results.filter(item => item.duplicate === true).length, 7);
});

test("same attempt identity with changed content is a hard conflict", async () => {
  const ledger = makeLedger();
  await call(ledger, { ...record, recordedAt: now });
  const conflict = await call(ledger, { ...record, category: "network_error", recordedAt: now });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.code, "PDF_PROVIDER_ATTEMPT_IDEMPOTENCY_CONFLICT");
});

test("invalid identity and excess attempts are rejected", async () => {
  const ledger = makeLedger();
  const invalid = await call(ledger, { ...record, sourceId: "unknown", recordedAt: now });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.code, "INVALID_PDF_PROVIDER_ATTEMPT");
  for (let n = 1; n <= 3; n++) {
    await call(ledger, { ...record, attemptId: record.batchId + ":" + n,
      attemptNumber: n, credentialId: "gemini-" + n, recordedAt: now });
  }
  const fourth = await call(ledger, { ...record, attemptId: record.batchId + ":4",
    attemptNumber: 4, recordedAt: now });
  assert.equal(fourth.status, 400);
});

test("adapter uses a dedicated per-batch object and propagates ledger failures", async () => {
  const ledger = makeLedger();
  let objectName;
  const recorder = createPdfProviderAttemptRecorder({
    ledgerNamespace: {
      idFromName(name) { objectName = name; return name; },
      get() { return { fetch: (input, init) => ledger.fetch(new Request(input, init)) }; },
    },
    now: () => now,
  });
  const result = await recorder(record);
  assert.equal(objectName, "pdf-provider-attempts:batch-42:p1-2");
  assert.equal(result.duplicate, false);
  const failing = createPdfProviderAttemptRecorder({
    ledgerNamespace: { idFromName: name => name, get: () => ({
      fetch: async () => new Response(JSON.stringify({ ok: false, code: "LEDGER_UNAVAILABLE" }), { status: 503 }),
    }) },
    now: () => now,
  });
  await assert.rejects(failing(record), /LEDGER_UNAVAILABLE/);
});
