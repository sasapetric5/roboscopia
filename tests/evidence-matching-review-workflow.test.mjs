import test from "node:test";
import assert from "node:assert/strict";
import { runEvidenceMatchingReviewWorkflow } from "../adapters/evidence-matching-review-workflow.mjs";

const db = { schemaVersion: "2.1.0" };
const claim = {
  claimId: "claim-1", modelId: "spot", model: "Spot",
  specification: "Maximum speed", value: 1.6, unit: "m/s",
  configurationId: null, sourceId: "src-1",
  sourceUrl: "https://manufacturer.example/spec",
};
const candidate = {
  candidateId: "candidate-1", field: "speed", extractedValue: 1.6,
  unit: "m/s", modelId: "spot", configurationId: null,
  sourceUrl: "https://manufacturer.example/manual.pdf", sourceId: "src-1",
  documentId: "doc-spot-b", documentRevision: "Rev B",
  documentSha256: "a".repeat(64), exactMatch: "Maximum speed 1.6 m/s",
  evidenceQuote: "Maximum speed 1.6 m/s",
  evidenceLocator: { page: 4, line: 12 }, reviewStatus: "extracted_unverified",
};
const input = () => ({
  db,
  sourceReport: { claims: [claim] },
  extractionReports: [{ candidates: [candidate] }],
  now: Date.parse("2026-12-08T12:00:00Z"),
});

test("connects deterministic matching directly to the human review queue", () => {
  const result = runEvidenceMatchingReviewWorkflow(input());
  assert.equal(result.status, "review_required");
  assert.equal(result.counts.claims, 1);
  assert.equal(result.counts.comparisons, 1);
  assert.equal(result.counts.openReviewItems, 1);
  assert.equal(result.matchingReport.matches[0].status, "value_match_unverified");
  assert.equal(result.reviewQueue.items[0].status, "open");
  assert.equal(result.reviewQueue.items[0].document.documentId, "doc-spot-b");
  assert.equal(result.policy.automaticApproval, false);
  assert.equal(result.policy.catalogMutated, false);
  assert.equal(result.policy.persistencePerformed, false);
});

test("keeps missing evidence visible as a high-priority review item", () => {
  const args = input();
  args.extractionReports = [];
  const result = runEvidenceMatchingReviewWorkflow(args);
  assert.equal(result.status, "review_required");
  assert.equal(result.counts.openReviewItems, 1);
  assert.equal(result.reviewQueue.items[0].matchStatus, "no_matching_evidence");
  assert.equal(result.reviewQueue.items[0].priority, "high");
});

test("closes an item only when a valid explicit human decision is supplied", () => {
  const args = input();
  const first = runEvidenceMatchingReviewWorkflow(args);
  args.decisions = [{
    matchId: first.matchingReport.matches[0].matchId,
    outcome: "supported",
    evidenceLocator: "Manual Rev B, page 4, speed row",
    note: "Model, source and value checked.",
    reviewer: "reviewer",
    reviewedAt: "2026-12-08T11:00:00Z",
  }];
  const result = runEvidenceMatchingReviewWorkflow(args);
  assert.equal(result.status, "review_complete");
  assert.equal(result.counts.openReviewItems, 0);
  assert.equal(result.counts.resolvedReviewItems, 1);
  assert.equal(result.reviewQueue.items[0].humanReview.outcome, "supported");
  assert.equal(result.policy.catalogMutationAllowed, false);
});

test("rejects incomplete workflow input", () => {
  assert.throws(
    () => runEvidenceMatchingReviewWorkflow({ db, sourceReport: { claims: "invalid" } }),
    /INVALID_EVIDENCE_MATCHING_REVIEW_WORKFLOW_INPUT/,
  );
});
