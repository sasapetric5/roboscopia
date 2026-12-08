import test from "node:test";
import assert from "node:assert/strict";
import { buildAutonomousPublicationGates } from "../scripts/autonomous-publication-gate-adapter.mjs";

const candidate = {
  id: "robot-spot",
  claims: [{ claimId: "claim-1", modelId: "spot", sourceId: "src-1", sourceUrl: "https://maker.example/spec" }],
  mediaAssets: [{ id: "asset-1", documentId: "doc-1", sourceId: "src-1", sha256: "a".repeat(64) }],
};
const sourceVerificationReport = {
  claims: [{ claimId: "claim-1", sourceId: "src-1", outcome: "supported", evidenceLocator: "p. 4, Payload", reviewedBy: "reviewer", reviewedAt: "2026-12-01T10:00:00.000Z" }],
  sources: [{ sourceId: "src-1", sourceReviewStatus: "verified" }],
};
const matchingReport = {
  policy: { catalogMutated: false, automaticApproval: false },
  matches: [{
    claimId: "claim-1", status: "value_match_unverified", valueComparison: "equal",
    identity: { sameModel: true, sameSourceId: true },
    evidence: {
      exactMatch: true, modelId: "spot", sourceId: "src-1",
      documentSha256: "b".repeat(64), evidenceQuote: "Payload up to 14 kg",
      evidenceLocator: "p. 4, Payload",
    },
  }],
};
const rightsDecisions = [{
  assetId: "asset-1", operation: "PUBLIC_DISPLAY",
  decision: {
    status: "APPROVED", operation: "PUBLIC_DISPLAY",
    evidence: { assetId: "asset-1", documentId: "doc-1", evidenceSha256: "a".repeat(64) },
  },
}];
const qualityGates = Object.fromEntries([
  "content", "seo", "internal_links", "external_sources", "security", "duplicates", "freshness",
].map(name => [name, { status: "passed" }]));

test("passes factual, provenance and media gates only with exact verified evidence and asset rights", () => {
  const result = buildAutonomousPublicationGates({ candidate, sourceVerificationReport, matchingReport, rightsDecisions, qualityGates });
  assert.equal(result.gates.facts.status, "passed");
  assert.equal(result.gates.provenance.status, "passed");
  assert.equal(result.gates.media_rights.status, "passed");
  assert.equal(result.metrics.claimsSupported, 1);
  assert.equal(result.metrics.mediaAssetsRightsCleared, 1);
});

test("does not treat a numeric match as verified when source claim is pending", () => {
  const report = structuredClone(sourceVerificationReport);
  report.claims[0].outcome = "pending";
  const result = buildAutonomousPublicationGates({ candidate, sourceVerificationReport: report, matchingReport, rightsDecisions, qualityGates });
  assert.equal(result.gates.facts.status, "needs_verification");
});

test("quarantines publication when any media asset lacks exact-hash display rights", () => {
  const result = buildAutonomousPublicationGates({ candidate, sourceVerificationReport, matchingReport, rightsDecisions: [], qualityGates });
  assert.equal(result.gates.media_rights.status, "failed");
});

test("requires unique exact matching evidence and verified source provenance", () => {
  const report = structuredClone(matchingReport);
  report.matches.push(structuredClone(report.matches[0]));
  const result = buildAutonomousPublicationGates({ candidate, sourceVerificationReport, matchingReport: report, rightsDecisions, qualityGates });
  assert.equal(result.gates.facts.status, "needs_verification");
});

test("leaves missing independent quality gates pending", () => {
  const result = buildAutonomousPublicationGates({ candidate, sourceVerificationReport, matchingReport, rightsDecisions, qualityGates: {} });
  assert.equal(result.gates.seo.status, "needs_verification");
  assert.equal(result.gates.security.status, "needs_verification");
});

test("rejects incomplete candidate or untrusted matching report", () => {
  assert.throws(() => buildAutonomousPublicationGates({ candidate: { id: "x" } }), /candidate/);
  assert.throws(() => buildAutonomousPublicationGates({
    candidate, sourceVerificationReport,
    matchingReport: { matches: [], policy: { catalogMutated: true, automaticApproval: false } },
  }), /read-only/);
});

test("accepts a media operation-scope approval only for the exact asset, document and hash", () => {
  const scoped = [{
    operation: "commercial_display", status: "APPROVED",
    asset: { assetId: "asset-1", documentId: "doc-1", sha256: "a".repeat(64) },
  }];
  const result = buildAutonomousPublicationGates({
    candidate, sourceVerificationReport, matchingReport,
    mediaOperationDecisions: scoped, qualityGates,
  });
  assert.equal(result.gates.media_rights.status, "passed");
  assert.equal(result.metrics.mediaAssetsRightsCleared, 1);
});

test("keeps restricted, mismatched and ambiguous media operation decisions blocked", () => {
  const base = {
    operation: "commercial_display", status: "APPROVED",
    asset: { assetId: "asset-1", documentId: "doc-1", sha256: "a".repeat(64) },
  };
  for (const decision of [
    { ...base, status: "RESTRICTED", conditions: ["ATTRIBUTION_REQUIRED"] },
    { ...base, asset: { ...base.asset, sha256: "c".repeat(64) } },
    { ...base, asset: { ...base.asset, documentId: "other-doc" } },
  ]) {
    const result = buildAutonomousPublicationGates({
      candidate, sourceVerificationReport, matchingReport,
      mediaOperationDecisions: [decision], qualityGates,
    });
    assert.equal(result.gates.media_rights.status, "failed");
  }
  const ambiguous = buildAutonomousPublicationGates({
    candidate, sourceVerificationReport, matchingReport,
    mediaOperationDecisions: [base, base], qualityGates,
  });
  assert.equal(ambiguous.gates.media_rights.status, "failed");
});

test("does not let a scoped approval override a conflicting direct rights decision", () => {
  const scoped = [{
    operation: "commercial_display", status: "APPROVED",
    asset: { assetId: "asset-1", documentId: "doc-1", sha256: "a".repeat(64) },
  }];
  const conflicting = [{
    assetId: "asset-1", operation: "PUBLIC_DISPLAY",
    decision: { status: "QUARANTINED", operation: "PUBLIC_DISPLAY" },
  }];
  const result = buildAutonomousPublicationGates({
    candidate, sourceVerificationReport, matchingReport,
    rightsDecisions: conflicting, mediaOperationDecisions: scoped, qualityGates,
  });
  assert.equal(result.gates.media_rights.status, "failed");
});
