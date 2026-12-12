import test from "node:test";
import assert from "node:assert/strict";
import { evaluateAcquisitionPreflight, evaluateAcquiredAsset } from "../scripts/universal-acquisition-rights-gate.mjs";

const NOW = "2026-12-12T12:00:00.000Z";
const HASH = "a".repeat(64);
const RIGHTS_HASH = "b".repeat(64);
const source = {
  id: "src-gate-1", url: "https://docs.example/", reviewStatus: "verified",
  authorityTier: "manufacturer_primary",
  rights: {
    processingPermitted: true, automatedAccessPermitted: true,
    redistributionPermitted: "not_permitted", reviewedBy: "reviewer",
    reviewedAt: "2026-12-01T00:00:00.000Z", basis: "Scoped source rights review",
    accessTermsReview: {
      status: "verified", automatedDownloadPermitted: true,
      sourceUrl: "https://docs.example/", evidenceUrl: "https://docs.example/terms",
      evidenceSha256: RIGHTS_HASH, locator: "Terms section 4", reviewer: "reviewer",
      basis: "Terms explicitly permit automated retrieval of these documents",
      reviewedAt: "2026-12-01T00:00:00.000Z"
    }
  }
};
function document(mediaType = "pdf") {
  const url = "https://docs.example/manual." + (mediaType === "pdf" ? "pdf" : mediaType === "image" ? "jpg" : mediaType === "video" ? "mp4" : "html");
  const scopedEvidence = (assetId = "asset-1") => ({
    assetId, url: "https://docs.example/rights-evidence", sha256: RIGHTS_HASH,
    locator: "Rights grant section 2", reviewer: "reviewer",
    basis: "Exact asset permission reviewed", reviewedAt: "2026-12-01T00:00:00.000Z"
  });
  return {
    id: "doc-1", sourceId: source.id, mediaType, url, canonicalUrl: url,
    assetId: "asset-1", sha256: HASH,
    rightsEvidence: {
      documentId: "doc-1", assetId: "asset-1", documentUrl: url,
      url: "https://docs.example/rights-evidence", sha256: RIGHTS_HASH,
      documentSha256: HASH, locator: "Licence section 1",
      evidenceKind: "official_document_license", licenseId: "CC0-1.0",
      permissions: { automatedAccess: true, download: true, process: true,
        publicDisplay: true, redistribute: false, derivative: true, commercialUse: true },
      mediaOperationScope: {
        host_storage: { ...scopedEvidence(), permitted: true }
      },
      rightsholderAuthority: { ...scopedEvidence(), status: "verified" },
      thirdPartyRights: { ...scopedEvidence(), status: "cleared" },
      securityReview: { status: "passed", assetId: "asset-1", contentSha256: HASH,
        malwareScanPassed: true, fileTypeVerified: true, scannedAt: "2026-12-11T00:00:00.000Z" }
    },
    securityReview: { status: "passed", assetId: "asset-1", contentSha256: HASH,
      malwareScanPassed: true, fileTypeVerified: true, scannedAt: "2026-12-11T00:00:00.000Z" }
  };
}
const preflight = (overrides = {}) => evaluateAcquisitionPreflight({
  source, document: document("pdf"), mediaType: "pdf",
  context: { robotsAllowed: true, commercialUse: true }, now: NOW, ...overrides
});

test("all supported types require exact source terms and document rights before network access", () => {
  for (const mediaType of ["text", "image", "video", "pdf"]) {
    const doc = document(mediaType);
    const result = evaluateAcquisitionPreflight({
      source, document: doc, mediaType,
      context: { robotsAllowed: true, commercialUse: true }, now: NOW
    });
    assert.equal(result.downloadPermitted, true, mediaType + ": " + result.reasonCodes.join(","));
  }
});

test("robots denial blocks acquisition before network access", () => {
  const result = preflight({ context: { robotsAllowed: false, commercialUse: true } });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "ROBOTS_POLICY_NOT_CLEARED");
});

test("public availability without reviewed automated-download terms is insufficient", () => {
  const altered = structuredClone(source);
  altered.rights.accessTermsReview.automatedDownloadPermitted = false;
  const result = evaluateAcquisitionPreflight({
    source: altered, document: document(), mediaType: "pdf",
    context: { robotsAllowed: true, commercialUse: true }, now: NOW
  });
  assert.equal(result.reasonCodes[0], "ACCESS_TERMS_NOT_CLEARED_FOR_AUTOMATED_DOWNLOAD");
});

test("unknown intended use and URL mismatch fail closed", () => {
  assert.equal(preflight({ context: { robotsAllowed: true } }).reasonCodes[0], "INTENDED_USE_NOT_DECLARED");
  const doc = document(); doc.url = "https://docs.example/other.pdf";
  assert.equal(preflight({ document: doc }).reasonCodes[0], "CANONICAL_DOCUMENT_BINDING_INVALID");
});

test("post-download text/PDF storage requires exact hash, security and processing rights", () => {
  const result = evaluateAcquiredAsset({
    source, document: document("pdf"), mediaType: "pdf",
    context: { commercialUse: true }, now: NOW
  });
  assert.equal(result.storagePermitted, true, result.reasonCodes.join(","));
});

test("post-download image/video storage requires asset authority, third-party and operation scope", () => {
  for (const mediaType of ["image", "video"]) {
    const result = evaluateAcquiredAsset({
      source, document: document(mediaType), mediaType,
      context: { commercialUse: true, downloadAuthorizationConfirmed: true }, now: NOW
    });
    assert.equal(result.storagePermitted, true, mediaType + ": " + result.reasonCodes.join(","));
  }
});

test("post-download gate quarantines an asset with failed security scan", () => {
  const doc = document("pdf"); doc.securityReview.malwareScanPassed = false;
  const result = evaluateAcquiredAsset({ source, document: doc, mediaType: "pdf", now: NOW });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "ASSET_SECURITY_REVIEW_NOT_PASSED");
});

test("unapproved image authority blocks storage even when licence metadata exists", () => {
  const doc = document("image"); doc.rightsEvidence.rightsholderAuthority.status = "pending";
  const result = evaluateAcquiredAsset({
    source, document: doc, mediaType: "image",
    context: { commercialUse: true, downloadAuthorizationConfirmed: true }, now: NOW
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "RIGHTSHOLDER_AUTHORITY_NOT_VERIFIED");
});
