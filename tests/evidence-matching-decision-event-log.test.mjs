import test from "node:test";
import assert from "node:assert/strict";
import { appendEvidenceMatchingDecision } from "../scripts/record-evidence-matching-decision.mjs";
import { readEvidenceMatchingDecisionEvents } from "../scripts/evidence-matching-review-engine.mjs";

const decision = {
  matchId: "match-1",
  claimId: "claim-1",
  candidateId: "candidate-1",
  modelId: "parol6",
  documentId: "source-robotics-parol6-manual-release1-2026-a",
  documentSha256: "e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f",
  outcome: "supported",
  evidenceLocator: "PDF p.53, payload row",
  note: "Reviewed exact page and row.",
  reviewer: "reviewer",
  reviewedAt: "2026-12-08T15:00:00.000Z",
};

test("matching engine reads valid append-only reviewer events", () => {
  const store = appendEvidenceMatchingDecision({ events: [] }, decision);
  assert.deepEqual(readEvidenceMatchingDecisionEvents(store), [decision]);
});

test("matching engine rejects tampered event payloads and broken chain links", () => {
  const store = appendEvidenceMatchingDecision({ events: [] }, decision);
  const changedPayload = structuredClone(store);
  changedPayload.events[0].decision.note = "tampered";
  assert.throws(() => readEvidenceMatchingDecisionEvents(changedPayload), /integrity check failed/);
  const changedLink = structuredClone(store);
  changedLink.events[0].previousHash = "wrong";
  assert.throws(() => readEvidenceMatchingDecisionEvents(changedLink), /integrity check failed/);
});

test("matching engine rejects incorrect event count and head hash", () => {
  const store = appendEvidenceMatchingDecision({ events: [] }, decision);
  assert.throws(() => readEvidenceMatchingDecisionEvents({ ...store, eventCount: 0 }), /event count/);
  assert.throws(() => readEvidenceMatchingDecisionEvents({ ...store, headHash: "wrong" }), /head hash/);
});
