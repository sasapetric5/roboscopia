import test from "node:test";
import assert from "node:assert/strict";
import { buildParol6MatchingReviewQueue } from "../scripts/parol6-matching-review-queue.mjs";

const hash = "e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f";
function match(index, status = "value_match_unverified", overrides = {}) {
  return {
    matchId: `match-${index}`,
    claimId: `claim-${index}`,
    candidateId: `candidate-${index}`,
    status,
    field: index === 0 ? "payload" : "technical_specification",
    catalog: { modelId: "parol6", model: "PAROL6", specification: `spec-${index}`, value: "1", unit: "kg" },
    evidence: {
      modelId: "parol6",
      documentId: "source-robotics-parol6-manual-release1-2026-a",
      documentSha256: hash,
      sourceId: "src-0020",
      sourceUrl: "https://docs.source-robotics.com/PAROL-docs/1/assets/PAROL6-manual.pdf",
      evidenceLocator: `PDF p.${50 + index}`,
    },
    humanReview: null,
    ...overrides,
  };
}

test("creates exactly scoped PAROL6 queue items and preserves matching statuses", () => {
  const matches = Array.from({ length: 21 }, (_, index) =>
    match(index, index < 14 ? "value_match_unverified" : "non_scalar_review"));
  matches.push(match(30, "model_mismatch", {
    catalog: { modelId: "other-model" },
  }));
  matches.push(match(31, "model_mismatch", {
    evidence: { ...match(31).evidence, modelId: "other-model" },
  }));

  const queue = buildParol6MatchingReviewQueue({ matches });
  assert.equal(queue.counts.total, 21);
  assert.equal(queue.counts.automatedProcessing, 14);
  assert.equal(queue.counts.exceptionReview, 7);
  assert.equal(queue.counts.valueMatchUnverified, 14);
  assert.equal(queue.counts.nonScalarReview, 7);
  assert.ok(queue.items.every(item =>
    item.modelId === "parol6" &&
    item.documentId === "source-robotics-parol6-manual-release1-2026-a" &&
    item.documentSha256 === hash &&
    (item.status === "automated_processing" || item.status === "human_review_required") &&
    item.reviewRequired === (item.matchingStatus === "non_scalar_review") &&
    item.catalogMutationAllowed === false &&
    item.automaticApproval === false
  ));
  assert.equal(queue.policy.crossModelComparisonsExcluded, true);
});

test("does not treat matching candidates as approved or mutate catalog", () => {
  const report = { matches: [match(1)] };
  const before = JSON.stringify(report);
  const queue = buildParol6MatchingReviewQueue(report);
  assert.equal(queue.items[0].matchingStatus, "value_match_unverified");
  assert.equal(queue.items[0].status, "automated_processing");
  assert.equal(JSON.stringify(report), before);
  assert.equal(queue.policy.catalogMutation, false);
  assert.equal(queue.policy.automaticApproval, false);
});

test("rejects an exact-scope result without a valid registered document hash", () => {
  const item = match(1);
  item.evidence.documentSha256 = "not-a-sha256";
  assert.throws(() => buildParol6MatchingReviewQueue({ matches: [item] }), /valid document SHA-256/);
});

test("fails closed when no exact model and document matches exist", () => {
  assert.throws(() => buildParol6MatchingReviewQueue({ matches: [match(1, "model_mismatch", {
    catalog: { modelId: "different-model" },
  })] }), /No exact model\/document-scoped/);
});

test("rejects duplicate matching identities in the scoped queue", () => {
  const first = match(1);
  const duplicate = { ...match(2), matchId: first.matchId };
  assert.throws(() => buildParol6MatchingReviewQueue({ matches: [first, duplicate] }), /Duplicate matching result ID/);
});

test("marks a decision as reviewed without treating it as publication approval", () => {
  const item = match(40);
  item.humanReview = {
    outcome: "supported",
    evidenceLocator: "PDF p.53, payload row",
    note: "Reviewed by a human.",
    reviewer: "reviewer",
    reviewedAt: "2026-12-08T15:00:00.000Z",
  };
  const queue = buildParol6MatchingReviewQueue({ matches: [item] });
  assert.equal(queue.items[0].status, "reviewed");
  assert.equal(queue.counts.reviewed, 1);
  assert.equal(queue.counts.exceptionReview, 0);
  assert.equal(queue.items[0].humanReview.outcome, "supported");
  assert.equal(queue.policy.catalogMutation, false);
  assert.equal(queue.policy.automaticApproval, false);
});
