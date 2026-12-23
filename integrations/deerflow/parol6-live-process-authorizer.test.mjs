import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createParol6LiveProcessAuthorizer } from "./parol6-live-process-authorizer.mjs";

const NOW = "2026-12-23T12:00:00.000Z";
const EXPECTED = {
  jobId: "parol6-job-17", sourceId: "src-0020",
  documentId: "source-robotics-parol6-manual-release1-2026-a",
  sha256: "e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f",
  ownerUserId: "roboscopia-owner-7", threadId: "parol6-thread-17",
};
async function records() {
  const [evidencePackage, db] = await Promise.all([
    readFile(new URL("../../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../../data/robots.json", import.meta.url), "utf8").then(JSON.parse),
  ]);
  return {
    job: { jobId: EXPECTED.jobId, userId: EXPECTED.ownerUserId, workflowId: "parol6-document-v1",
      status: "running", sourceId: EXPECTED.sourceId, documentId: EXPECTED.documentId, sha256: EXPECTED.sha256 },
    evidencePackage, canonicalSource: db.sources.find(item => item.id === EXPECTED.sourceId),
  };
}

test("authorizes exact current PAROL6 PROCESS identity", async () => {
  const current = await records();
  let calls = 0;
  const authorize = createParol6LiveProcessAuthorizer({
    resolveAuthoritativeContext: async identity => { calls++; assert.equal(identity.jobId, EXPECTED.jobId); return current; },
    now: () => NOW,
  });
  const decision = await authorize(EXPECTED);
  assert.equal(calls, 1);
  assert.equal(decision.ok, true);
  assert.equal(decision.status, "APPROVED");
  assert.equal(decision.operation, "PROCESS");
  assert.equal(decision.evidence.documentId, EXPECTED.documentId);
  assert.match(decision.decisionId, /^rights-decision-[a-f0-9]{64}$/);
  assert.equal(decision.evaluatedAt, Math.floor(Date.parse(NOW) / 1000));
});

test("re-resolves current rights and detects a later revocation", async () => {
  const current = await records();
  let calls = 0;
  const authorize = createParol6LiveProcessAuthorizer({
    resolveAuthoritativeContext: async () => { calls++; return structuredClone(current); },
    now: () => NOW,
  });
  assert.equal((await authorize(EXPECTED)).ok, true);
  current.canonicalSource.rights.processingPermitted = false;
  const denied = await authorize(EXPECTED);
  assert.equal(calls, 2);
  assert.equal(denied.ok, false);
  assert.equal(denied.status, "QUARANTINED");
});

test("rejects wrong job owner, state, document, source and hash", async () => {
  const current = await records();
  for (const changed of [
    { ...current, job: { ...current.job, userId: "another-owner" } },
    { ...current, job: { ...current.job, status: "completed" } },
    { ...current, evidencePackage: { ...current.evidencePackage, id: "other-document" } },
    { ...current, canonicalSource: { ...current.canonicalSource, id: "other-source" } },
  ]) {
    const authorize = createParol6LiveProcessAuthorizer({ resolveAuthoritativeContext: async () => changed, now: () => NOW });
    assert.equal((await authorize(EXPECTED)).ok, false);
  }
  const authorize = createParol6LiveProcessAuthorizer({ resolveAuthoritativeContext: async () => current, now: () => NOW });
  await assert.rejects(authorize({ ...EXPECTED, sha256: "bad" }), /PAROL6_LIVE_PROCESS_IDENTITY_INVALID/);
});

test("does not reuse a stale cached package snapshot", async () => {
  const current = await records();
  let generation = 0;
  const authorize = createParol6LiveProcessAuthorizer({
    resolveAuthoritativeContext: async () => {
      generation++;
      return generation === 1 ? current : {
        ...current, evidencePackage: { ...current.evidencePackage,
          document: { ...current.evidencePackage.document, sha256: "0".repeat(64) } },
      };
    },
    now: () => NOW,
  });
  assert.equal((await authorize(EXPECTED)).ok, true);
  assert.equal((await authorize(EXPECTED)).ok, false);
});
