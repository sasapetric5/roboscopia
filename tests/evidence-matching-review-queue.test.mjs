import test from "node:test";
import assert from "node:assert/strict";
import { buildEvidenceMatchingReviewQueue } from "../scripts/evidence-matching-review-queue.mjs";

const baseReport = () => ({
  engineVersion: "1.0.0",
  generatedAt: "2026-12-04T08:00:00.000Z",
  policy: { automaticApproval: false, catalogMutated: false },
  matches: [
    {
      matchId: "match-1", claimId: "claim-1", candidateId: "candidate-1",
      field: "payload", status: "non_scalar_review", reviewRequired: true,
      catalogMutationAllowed: false,
      catalog: { modelId: "parol6", specification: "Payload", value: "1 kg near base; 0.5 kg full workspace" },
      evidence: { documentId: "doc-parol6-b", documentRevision: "Rev B", documentSha256: "b".repeat(64), documentDate: "2026-10-01", evidenceQuote: "Payload | 1 kg near base; 0.5 kg across full workspace", evidenceLocator: { page: 53, line: 14 } },
      humanReview: null,
    },
    {
      matchId: "match-2", claimId: "claim-2", candidateId: null,
      field: "tool_speed_limits", status: "no_matching_evidence", reviewRequired: true,
      catalogMutationAllowed: false, catalog: { specification: "Tool speed limits" },
      evidence: null, humanReview: null,
    },
  ],
});

test("creates open review items for every comparison, including missing evidence", () => {
  const queue = buildEvidenceMatchingReviewQueue(baseReport());
  assert.equal(queue.queueVersion, "1.0.0");
  assert.equal(queue.counts.total, 2);
  assert.equal(queue.counts.open, 2);
  assert.equal(queue.counts.resolved, 0);
  assert.equal(queue.items[0].evidence.evidenceLocator.page, 53);
  assert.equal(queue.items[1].candidateId, null);
  assert.equal(queue.items[1].priority, "high");
  assert.equal(queue.policy.automaticApproval, false);
  assert.equal(queue.policy.catalogMutated, false);
});

test("surfaces document identity and an actionable reason for revision mismatches", () => {
  const report = baseReport();
  report.matches[0].status = "document_identity_unverified";
  report.matches[0].identity = {
    expectedDocumentIdentity: true,
    documentIdMismatch: false,
    documentRevisionMismatch: true,
    documentHashMismatch: false,
    documentIdentityUnverified: true,
  };
  const queue = buildEvidenceMatchingReviewQueue(report);
  const item = queue.items[0];
  assert.equal(item.priority, "high");
  assert.match(item.reason, /document revision differs from the catalog claim/);
  assert.equal(item.document.documentId, "doc-parol6-b");
  assert.equal(item.document.revision, "Rev B");
  assert.equal(item.document.sha256, "b".repeat(64));
  assert.equal(item.identityDiagnostics.documentRevisionMismatch, true);
  assert.equal(item.status, "open");
  assert.equal(item.catalogMutationAllowed, false);
});

test("explains exact document ID, revision and hash failures", () => {
  const cases = [
    [{ documentIdMismatch: true }, /document ID differs/],
    [{ documentRevisionMismatch: true }, /document revision differs/],
    [{ documentHashMismatch: true }, /document SHA-256 differs/],
    [{ expectedDocumentIdentity: true }, /no valid SHA-256 hash/],
  ];
  for (const [identity, expected] of cases) {
    const report = baseReport();
    report.matches[0].status = "document_identity_unverified";
    report.matches[0].identity = identity;
    if (identity.expectedDocumentIdentity) report.matches[0].evidence.documentSha256 = null;
    const item = buildEvidenceMatchingReviewQueue(report).items[0];
    assert.match(item.reason, expected);
    assert.equal(item.status, "open");
    assert.equal(item.catalogMutationAllowed, false);
  }
});

test("only an explicit valid human decision closes a matching review item", () => {
  const report = baseReport();
  report.matches[0].humanReview = {
    outcome: "partially_supported",
    evidenceLocator: "PDF p.53, Specifications, Payload row",
    note: "Both workspace-dependent payload values and tool inclusion require review.",
    reviewer: "reviewer",
    reviewedAt: "2026-12-04T08:00:00.000Z",
  };
  const queue = buildEvidenceMatchingReviewQueue(report);
  assert.equal(queue.counts.resolved, 1);
  assert.equal(queue.counts.open, 1);
  assert.equal(queue.items[0].status, "resolved");
  assert.equal(queue.items[0].humanReview.outcome, "partially_supported");
  assert.equal(queue.items[1].status, "open");
});

test("fails closed if the matching report permits automatic approval or catalog mutation", () => {
  const report = baseReport();
  report.policy.automaticApproval = true;
  assert.throws(() => buildEvidenceMatchingReviewQueue(report), /prohibit automatic approval/);
  const changed = baseReport();
  changed.policy.catalogMutated = true;
  assert.throws(() => buildEvidenceMatchingReviewQueue(changed), /prohibit automatic approval/);
});

test("fails closed if any comparison bypasses human review without a verified automated resolution", () => {
  const report = baseReport();
  report.matches[0].reviewRequired = false;
  assert.throws(() => buildEvidenceMatchingReviewQueue(report), /automated-resolution or catalog-safety/);
  const changed = baseReport();
  changed.matches[0].catalogMutationAllowed = true;
  assert.throws(() => buildEvidenceMatchingReviewQueue(changed), /human-review or catalog-safety/);
});


test("automatically resolves only matches with both source and package verification gates", () => {
  const report = baseReport();
  report.matches[0] = {
    ...report.matches[0],
    status: "autonomously_verified",
    reviewRequired: false,
    autonomousVerification: {
      status: "verified",
      packageClaimSupported: true,
      automaticApproval: false,
      catalogMutationAllowed: false,
    },
  };
  const queue = buildEvidenceMatchingReviewQueue(report);
  assert.equal(queue.counts.automaticallyResolved, 1);
  assert.equal(queue.counts.open, 1);
  assert.equal(queue.items[0].status, "resolved");
  assert.equal(queue.items[0].resolution, "automated_evidence_verification");
  assert.equal(queue.items[0].reviewRequired, false);
  assert.equal(queue.items[0].catalogMutationAllowed, false);
  assert.equal(queue.items[1].status, "open");
  assert.equal(queue.policy.humanReviewRequired, true);
});
\ntest("does not mutate the matching report", () => {
  const report = baseReport();
  const before = JSON.stringify(report);
  buildEvidenceMatchingReviewQueue(report);
  assert.equal(JSON.stringify(report), before);
});

test("rejects incomplete or invalid human-review records", () => {
  const report = baseReport();
  report.matches[0].humanReview = { outcome: "supported", reviewer: "reviewer" };
  assert.throws(() => buildEvidenceMatchingReviewQueue(report), /invalid human review record/);
});
