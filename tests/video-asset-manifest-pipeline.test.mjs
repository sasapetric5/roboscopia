import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildVideoAssetManifest } from "../adapters/video-asset-manifest-pipeline.mjs";
import { loadRoboscopiaVisualIntelligenceEngine } from "../adapters/roboscopia-visual-intelligence.mjs";

const NOW = "2026-12-14T00:00:00.000Z";
const EVIDENCE_HASH = "a".repeat(64);
const source = {
  id: "src-video-1",
  authorityTier: "independent_primary",
  reviewStatus: "verified",
  rights: {
    processingPermitted: true,
    automatedAccessPermitted: true,
    redistributionPermitted: "permitted",
    reviewedBy: "rights-reviewer",
    reviewedAt: "2026-12-01T00:00:00.000Z",
    basis: "Reviewed source rights",
  },
};
const evidence = (assetId = "video-1") => ({
  assetId,
  url: "https://rights.example/evidence",
  sha256: EVIDENCE_HASH,
  locator: "Permission clause 2",
  reviewer: "rights-reviewer",
  basis: "Exact asset-scoped review",
  reviewedAt: "2026-12-01T00:00:00.000Z",
});
const bytes = Buffer.from([
  0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70,
  0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0,
  0x6d, 0x70, 0x34, 0x32,
]);
const HASH = createHash("sha256").update(bytes).digest("hex");
function document(extra = {}) {
  const assetId = "video-1";
  return {
    id: "doc-video-1",
    sourceId: source.id,
    assetId,
    mediaType: "video",
    mimeType: "video/mp4",
    url: "https://media.example/robot.mp4",
    sha256: HASH,
    rightsEvidence: {
      decisionRef: "video-rights-decision-001",
      documentId: "doc-video-1",
      assetId,
      documentUrl: "https://media.example/robot.mp4",
      url: "https://rights.example/license",
      sha256: EVIDENCE_HASH,
      documentSha256: HASH,
      locator: "Licence terms section 1",
      evidenceKind: "official_asset_license",
      licenseId: "CC-BY-4.0",
      permissions: {
        automatedAccess: true,
        download: true,
        process: true,
        publicDisplay: true,
        redistribute: true,
        derivative: true,
        commercialUse: true,
      },
      videoOperationScope: Object.fromEntries(
        ["video_embed", "video_download", "video_upload", "video_republish", "video_edit", "video_monetize"]
          .map(operation => [operation, { ...evidence(), permitted: true }])
      ),
      rightsholderAuthority: { ...evidence(), status: "verified" },
      thirdPartyRights: { ...evidence(), status: "cleared" },
      audioRights: { ...evidence(), status: "cleared", commercialUsePermitted: true },
      securityReview: {
        status: "passed",
        assetId,
        contentSha256: HASH,
        malwareScanPassed: true,
        fileTypeVerified: true,
        scannedAt: "2026-12-13T00:00:00.000Z",
      },
      channelOriginalityAssessment: {
        ...evidence(), status: "passed",
        meaningfulOriginalContribution: true,
        nonRepetitive: true,
      },
    },
    ...extra,
  };
}
const contexts = {
  video_embed: { attributionProvided: true, embedProviderAuthorization: true, platformTermsReviewed: true },
  video_download: { attributionProvided: true, downloadAuthorizationConfirmed: true },
  video_upload: { attributionProvided: true },
  video_republish: { attributionProvided: true },
  video_edit: { attributionProvided: true, downloadAuthorizationConfirmed: true, shareAlikeApplied: true },
  video_monetize: { attributionProvided: true, commercialUse: true },
};

test("video manifest verifies local bytes, MIME signature, SHA-256 and operation-specific rights", () => {
  const result = buildVideoAssetManifest({
    source, document: document(), assetBytes: bytes,
    operations: ["video_embed", "video_download"],
    contextByOperation: contexts,
    now: NOW,
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, "RESTRICTED");
  assert.equal(result.publicDisplayAllowed, true);
  assert.deepEqual(result.approvedOrRestrictedOperations, ["video_embed", "video_download"]);
  assert.deepEqual(result.quarantinedOperations, []);
  assert.equal(result.manifest.container, "ISO-BMFF");
  assert.equal(result.manifest.mimeType, "video/mp4");
  assert.equal(result.manifest.sha256, HASH);
  assert.equal(result.manifest.rightsDecisionRef, "video-rights-decision-001");
  assert.equal(result.manifest.visualIntelligenceAsset.kind, "video");
  assert.equal(result.manifest.visualIntelligenceAsset.rights.permissions.PUBLIC_DISPLAY, true);
  assert.match(result.manifest.manifestSha256, /^[a-f0-9]{64}$/);
  assert.equal(result.downloadPerformed, false);
  assert.equal(result.uploadPerformed, false);
  assert.equal(result.transcodePerformed, false);
  assert.equal(result.publicationEligible, false);
  assert.equal(result.catalogMutationAllowed, false);
});

test("a blocked video operation does not erase a separately allowed display operation", () => {
  const doc = document();
  delete doc.rightsEvidence.audioRights;
  const result = buildVideoAssetManifest({
    source, document: doc, assetBytes: bytes,
    operations: ["video_embed", "video_upload"],
    contextByOperation: contexts,
    now: NOW,
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, "PARTIALLY_ELIGIBLE");
  assert.equal(result.publicDisplayAllowed, true);
  assert.deepEqual(result.approvedOrRestrictedOperations, ["video_embed"]);
  assert.deepEqual(result.quarantinedOperations, ["video_upload"]);
  assert.equal(result.reasonCodes[0], "AUDIO_RIGHTS_NOT_CLEARED");
});

test("hash mismatch and container/MIME mismatch fail closed before rights evaluation", () => {
  const mismatch = buildVideoAssetManifest({
    source, document: { ...document(), sha256: "f".repeat(64) },
    assetBytes: bytes, operations: ["video_embed"], contextByOperation: contexts, now: NOW,
  });
  assert.equal(mismatch.reasonCodes[0], "VIDEO_CONTENT_HASH_MISMATCH");
  const mimeMismatch = buildVideoAssetManifest({
    source, document: { ...document(), mimeType: "video/webm" },
    assetBytes: bytes, operations: ["video_embed"], contextByOperation: contexts, now: NOW,
  });
  assert.equal(mimeMismatch.reasonCodes[0], "VIDEO_CONTAINER_MIME_MISMATCH");
});

test("video bytes and operation list are mandatory; no network fallback exists", () => {
  const missingBytes = buildVideoAssetManifest({
    source, document: document(), operations: ["video_embed"], contextByOperation: contexts, now: NOW,
  });
  assert.equal(missingBytes.reasonCodes[0], "VIDEO_BYTES_REQUIRED");
  const missingOps = buildVideoAssetManifest({
    source, document: document(), assetBytes: bytes, operations: [], contextByOperation: contexts, now: NOW,
  });
  assert.equal(missingOps.reasonCodes[0], "VIDEO_OPERATIONS_MUST_BE_EXPLICIT");
});

test("stable rights decision reference and canonical source identity are required", () => {
  const noDecision = document();
  delete noDecision.rightsEvidence.decisionRef;
  const missingRef = buildVideoAssetManifest({
    source, document: noDecision, assetBytes: bytes,
    operations: ["video_embed"], contextByOperation: contexts, now: NOW,
  });
  assert.equal(missingRef.reasonCodes[0], "VIDEO_RIGHTS_DECISION_REFERENCE_REQUIRED");
  const wrongSource = buildVideoAssetManifest({
    source, document: { ...document(), sourceId: "src-other" }, assetBytes: bytes,
    operations: ["video_embed"], contextByOperation: contexts, now: NOW,
  });
  assert.equal(wrongSource.reasonCodes[0], "VIDEO_ASSET_SOURCE_IDENTITY_MISMATCH");
});

test("provider authorization remains separate from video download permission", () => {
  const noProviderTerms = {
    ...contexts,
    video_embed: { attributionProvided: true, embedProviderAuthorization: false, platformTermsReviewed: true },
  };
  const result = buildVideoAssetManifest({
    source, document: document(), assetBytes: bytes,
    operations: ["video_embed"], contextByOperation: noProviderTerms, now: NOW,
  });
  assert.equal(result.ok, false);
  assert.equal(result.publicDisplayAllowed, false);
  assert.equal(result.reasonCodes[0], "VIDEO_EMBED_PROVIDER_TERMS_NOT_CLEARED");
  assert.equal(result.downloadPerformed, false);
});

test("video manifest feeds the Visual Intelligence Engine video channel only after PUBLIC_DISPLAY clearance", async () => {
  const result = buildVideoAssetManifest({
    source, document: document(), assetBytes: bytes,
    operations: ["video_embed"], contextByOperation: contexts, now: NOW,
  });
  const engine = await loadRoboscopiaVisualIntelligenceEngine();
  const selection = engine.select({
    objectType: "cnc-machine",
    data: {
      id: "cnc-video-profile",
      configurationId: "cnc-config-1",
      assets: [result.manifest.visualIntelligenceAsset],
    },
  });
  assert.equal(selection.channels.find(channel => channel.id === "video").status, "eligible");
  const blockedAsset = {
    ...result.manifest.visualIntelligenceAsset,
    rights: { decisionRef: "video-rights-decision-001", permissions: { PUBLIC_DISPLAY: false } },
  };
  const blocked = engine.select({
    objectType: "cnc-machine",
    data: { id: "cnc-video-profile", configurationId: "cnc-config-1", assets: [blockedAsset] },
  });
  assert.equal(blocked.channels.find(channel => channel.id === "video").status, "blocked_rights");
});
