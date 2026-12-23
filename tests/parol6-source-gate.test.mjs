import test from "node:test";
import assert from "node:assert/strict";
import database from "../data/robots.json" with { type: "json" };
import evidencePackage from "../data/evidence-packages/source-robotics-parol6-release1-2026-a.json" with { type: "json" };
import { createParol6ProcessGate } from "../worker/parol6-source-gate.mjs";

const principal = { authenticated: true, userId: "user-a", threadId: "thread-a" };
const sourceId = evidencePackage.document.sourceId;

test("PAROL6 PROCESS gate accepts only the reviewed user-supplied library copy", async () => {
  const gate = createParol6ProcessGate({ evidencePackage, database, now: () => "2026-12-23T12:00:00.000Z" });
  const result = await gate.assertProcessAllowed({ sourceId, principal });
  assert.equal(result.ok, true);
  assert.equal(result.operation, "PROCESS");
  assert.equal(result.downloadAuthorized, false);
  assert.equal(result.automatedAccessAuthorized, false);
  assert.equal(result.publicDisplayAuthorized, false);
  assert.equal(result.redistributionAuthorized, false);
});

test("PAROL6 PROCESS gate rejects unauthenticated principals and other source IDs", async () => {
  const gate = createParol6ProcessGate({ evidencePackage, database });
  const unauthenticated = await gate.assertProcessAllowed({
    sourceId, principal: { ...principal, authenticated: false },
  });
  const otherSource = await gate.assertProcessAllowed({
    sourceId: "src-0001", principal,
  });
  assert.equal(unauthenticated.ok, false);
  assert.equal(unauthenticated.code, "AUTHENTICATED_PROCESS_PRINCIPAL_REQUIRED");
  assert.equal(otherSource.ok, false);
  assert.equal(otherSource.code, "PAROL6_USER_SUPPLIED_SOURCE_REQUIRED");
});

test("PAROL6 PROCESS gate fails closed when scoped PROCESS rights are changed", async () => {
  const restrictedPackage = structuredClone(evidencePackage);
  restrictedPackage.rights.operationScope = ["DOWNLOAD"];
  const gate = createParol6ProcessGate({ evidencePackage: restrictedPackage, database });
  const result = await gate.assertProcessAllowed({ sourceId, principal });
  assert.equal(result.ok, false);
  assert.equal(result.code, "PAROL6_PROCESS_RIGHTS_NOT_APPROVED");
});
