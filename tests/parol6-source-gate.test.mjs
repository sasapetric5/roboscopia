import test from "node:test";
import assert from "node:assert/strict";
import evidencePackage from "../data/evidence-packages/source-robotics-parol6-release1-2026-a.json" with { type: "json" };
import robots from "../data/robots.json" with { type: "json" };
import { createParol6ProcessSourceGate } from "../integrations/deerflow/parol6-source-gate.mjs";

const sourceRecords = robots.sources.filter(source => source.id === evidencePackage.document.sourceId);
const principal = { authenticated: true, userId: "owner-1", threadId: "thread-1" };

test("canonical PAROL6 Evidence Package authorizes PROCESS only for exact source and authenticated principal", async () => {
  const gate = createParol6ProcessSourceGate({ evidencePackage, sourceRecords, now: () => "2026-12-23T12:00:00.000Z" });
  const result = await gate.assertProcessAllowed({ sourceId: evidencePackage.document.sourceId, principal });
  assert.equal(result.ok, true);
  assert.equal(result.operation, "PROCESS");
  assert.match(result.decisionId, /^parol6-[a-f0-9]{64}$/);
  assert.equal(result.evaluatedAt, Math.floor(Date.parse("2026-12-23T12:00:00.000Z") / 1000));
});

test("PROCESS gate rejects a different source and unauthenticated queue principal", async () => {
  const gate = createParol6ProcessSourceGate({ evidencePackage, sourceRecords, now: () => "2026-12-23T12:00:00.000Z" });
  assert.equal((await gate.assertProcessAllowed({ sourceId: "src-other", principal })).ok, false);
  assert.equal((await gate.assertProcessAllowed({ sourceId: evidencePackage.document.sourceId, principal: { ...principal, authenticated: false } })).ok, false);
});

test("PROCESS gate fails closed on missing or duplicate canonical source", () => {
  assert.throws(() => createParol6ProcessSourceGate({ evidencePackage, sourceRecords: [], now: () => "2026-12-23T12:00:00.000Z" }), /MUST_MATCH_EXACTLY_ONCE/);
  assert.throws(() => createParol6ProcessSourceGate({ evidencePackage, sourceRecords: [...sourceRecords, structuredClone(sourceRecords[0])], now: () => "2026-12-23T12:00:00.000Z" }), /MUST_MATCH_EXACTLY_ONCE/);
});

test("PROCESS gate fails closed when its clock is invalid", async () => {
  const gate = createParol6ProcessSourceGate({ evidencePackage, sourceRecords, now: () => "not-a-date" });
  const result = await gate.assertProcessAllowed({ sourceId: evidencePackage.document.sourceId, principal });
  assert.equal(result.ok, false);
  assert.equal(result.code, "PAROL6_PROCESS_CLOCK_INVALID");
});
