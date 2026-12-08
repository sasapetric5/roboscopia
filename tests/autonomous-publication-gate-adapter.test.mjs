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
  "content", "publication_rights", "seo", "internal_links", "external_sources", "security", "duplicates", "freshness",
].map(name => [name, { status: "passed" }]));

test("passes factual, provenance and media gates only with exact verified evidence and asset rights", () => {
  const result = buildAutonomousPublicationGates({ candidate, sourceVerificationReport, matchingReport, rightsDecisions, qualityGates });
  assert.equal(result.gates.facts.status, "passed");
  assert.equal(result.gates.provenance.status, "passed");
  assert.equal(result.gates.media_rights.status, "passed");
  assert.equal(result.gates.publication_rights.status, "passed");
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
  assert.equal(result.gates.publication_rights.status, "needs_verification");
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


test("verified CC0 asset passes the media operation engine and exact publication media gate", async () => {
  const { evaluateMediaOperationScope } = await import("../scripts/media-operation-scope-engine.mjs");
  const now = "2026-12-08T12:00:00.000Z";
  const sha256 = "a".repeat(64);
  const evidenceHash = "b".repeat(64);
  const source = {
    id: "src-1",
    authorityTier: "independent_primary",
    reviewStatus: "verified",
    rights: {
      processingPermitted: true,
      automatedAccessPermitted: true,
      redistributionPermitted: "unknown",
      reviewedBy: "rights-reviewer",
      reviewedAt: "2026-12-01T00:00:00.000Z",
      basis: "Reviewed source access and rights record"
    }
  };
  const scopedEvidence = {
    assetId: "asset-1",
    url: "https://rights.example/asset-evidence",
    sha256: evidenceHash,
    locator: "Asset rights record, section 1",
    reviewer: "rights-reviewer",
    basis: "Exact asset permission review",
    reviewedAt: "2026-12-01T00:00:00.000Z",
    permitted: true
  };
  const document = {
    id: "doc-1",
    sourceId: "src-1",
    assetId: "asset-1",
    mediaType: "image",
    url: "https://media.example/robot.jpg",
    sha256,
    rightsEvidence: {
      documentId: "doc-1",
      assetId: "asset-1",
      documentUrl: "https://media.example/robot.jpg",
      url: "https://rights.example/cc0-record",
      sha256: evidenceHash,
      documentSha256: sha256,
      locator: "CC0 deed and asset record",
      evidenceKind: "official_asset_license",
      licenseId: "CC0-1.0",
      permissions: {
        publicDisplay: true,
        commercialUse: true,
        download: true,
        process: true,
        derivative: true,
        redistribute: true,
        automatedAccess: true
      },
      mediaOperationScope: {
        commercial_display: scopedEvidence
      },
      rightsholderAuthority: {
        ...scopedEvidence,
        status: "verified"
      },
      thirdPartyRights: {
        ...scopedEvidence,
        status: "cleared"
      },
      securityReview: {
        status: "passed",
        assetId: "asset-1",
        contentSha256: sha256,
        malwareScanPassed: true,
        fileTypeVerified: true,
        scannedAt: "2026-12-07T00:00:00.000Z"
      }
    }
  };
  const decision = evaluateMediaOperationScope({
    source,
    document,
    operation: "commercial_display",
    context: { commercialUse: true, attributionProvided: false },
    now
  });
  assert.equal(decision.status, "APPROVED", decision.reasonCodes.join(","));
  assert.deepEqual(decision.dependencyDecisions.map(item => item.status), ["APPROVED", "APPROVED"]);
  assert.equal(decision.publicationEligible, false);
  assert.equal(decision.catalogMutationAllowed, false);

  const result = buildAutonomousPublicationGates({
    candidate,
    sourceVerificationReport,
    matchingReport,
    mediaOperationDecisions: [decision],
    qualityGates
  });
  assert.equal(result.gates.media_rights.status, "passed");
  assert.equal(result.metrics.mediaAssetsRightsCleared, 1);
  assert.equal(result.policy.catalogMutationAllowed, false);
  assert.equal(Object.values(result.gates).every(item => item.status === "passed"), true);
});
