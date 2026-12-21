import test from "node:test";
import assert from "node:assert/strict";
import { RoboscopiaSpiderLedgerDO } from "../adapters/roboscopia-spider-ledger-do.mjs";
import { createPdfProviderQuotaReservation } from "../ai/pdf-provider-quota-reservation.mjs";

const now = Date.parse("2026-12-21T08:00:00Z");
const id = "123e4567-e89b-42d3-a456-426614174000";

function makeLedger() {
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
  return new RoboscopiaSpiderLedgerDO({ storage });
}

const valid = {
  credentialId: "gemini-1", providerId: "gemini", quotaGroup: "gemini-account",
  idempotencyKey: "batch-42:gemini-1", batchId: "batch-42", dailyLimit: 2,
  now, credentialReady: true, freeUseConfirmed: true,
  modelBenchmarkPassed: true, requestBudgetRemaining: true,
};

function call(ledger, body) {
  return ledger.fetch(new Request("https://ledger.internal/quota/provider-reserve", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  })).then(async response => ({ status: response.status, ...(await response.json()) }));
}

test("provider quota reservation is one-shot and idempotency replay cannot execute twice", async () => {
  const ledger = makeLedger();
  const first = await call(ledger, valid);
  const replay = await call(ledger, valid);
  assert.equal(first.reserved, true);
  assert.equal(first.remainingRequests, 1);
  assert.equal(first.billingMode, "free");
  assert.equal(first.spendCeilingUsd, 0);
  assert.equal(replay.reserved, false);
  assert.equal(replay.category, "reservation_already_consumed");
});

test("independent quota groups have independent budgets and exhaustion is fail-closed", async () => {
  const ledgerA = makeLedger();
  const ledgerB = makeLedger();
  const first = await call(ledgerA, { ...valid, dailyLimit: 1 });
  const exhausted = await call(ledgerA, {
    ...valid, idempotencyKey: "batch-43:gemini-1", batchId: "batch-43", dailyLimit: 1,
  });
  const independent = await call(ledgerB, {
    ...valid, providerId: "mistral", quotaGroup: "mistral-account",
    credentialId: "mistral-1", dailyLimit: 1,
  });
  assert.equal(first.reserved, true);
  assert.equal(exhausted.reserved, false);
  assert.equal(exhausted.category, "quota_exhausted");
  assert.equal(independent.reserved, true);
});

test("reservation rejects missing free-use, benchmark or credential authorization", async () => {
  const ledger = makeLedger();
  for (const patch of [
    { credentialReady: false }, { freeUseConfirmed: false },
    { modelBenchmarkPassed: false }, { requestBudgetRemaining: false },
  ]) {
    const result = await call(ledger, { ...valid, ...patch });
    assert.equal(result.status, 400);
    assert.equal(result.code, "INVALID_PROVIDER_QUOTA_RESERVATION");
  }
});

test("idempotency key reused for a different batch or credential is a conflict", async () => {
  const ledger = makeLedger();
  assert.equal((await call(ledger, valid)).reserved, true);
  const conflict = await call(ledger, { ...valid, batchId: "other-batch" });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.code, "PROVIDER_QUOTA_IDEMPOTENCY_CONFLICT");
});

test("adapter binds reservations to quota-group Durable Object and trusted authorization", async () => {
  const ledger = makeLedger();
  let objectName;
  const adapter = createPdfProviderQuotaReservation({
    ledgerNamespace: {
      idFromName(name) { objectName = name; return name; },
      get() { return { fetch: (input, init) => ledger.fetch(new Request(input, init)) }; },
    },
    getCredentialAuthorization: async credentialId => {
      assert.equal(credentialId, "gemini-1");
      return {
        credentialReady: true, freeUseConfirmed: true,
        modelBenchmarkPassed: true, requestBudgetRemaining: true,
      };
    },
    getDailyLimit: async () => 3,
    now: () => now,
  });
  const result = await adapter({
    credentialId: "gemini-1", providerId: "gemini", quotaGroup: "gemini-account",
    idempotencyKey: "batch-42:gemini-1", batchId: "batch-42",
    maximumRequests: 1, spendCeilingUsd: 0,
  });
  assert.equal(objectName, "provider-quota:gemini-account:2026-12-21");
  assert.equal(result.reserved, true);
  assert.equal(result.authorization.freeUseConfirmed, true);
});

test("adapter fails closed when dependencies or trusted authorization are unavailable", async () => {
  assert.throws(() => createPdfProviderQuotaReservation(), /DEPENDENCIES_REQUIRED/);
  const adapter = createPdfProviderQuotaReservation({
    ledgerNamespace: { idFromName: name => name, get: () => ({ fetch: (input, init) => makeLedger().fetch(new Request(input, init)) }) },
    getCredentialAuthorization: async () => ({ credentialReady: false }),
    getDailyLimit: async () => 3,
    now: () => now,
  });
  const result = await adapter({
    credentialId: "gemini-1", providerId: "gemini", quotaGroup: "gemini-account",
    idempotencyKey: "batch-42:gemini-1", batchId: "batch-42",
    maximumRequests: 1, spendCeilingUsd: 0,
  });
  assert.equal(result.reserved, false);
  assert.equal(result.category, "FREE_QUOTA_NOT_CONFIRMED");
});
