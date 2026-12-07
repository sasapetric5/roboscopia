import test from "node:test";
import assert from "node:assert/strict";
import { evaluateMediaOperationScope, evaluateMediaOperationMatrix } from "../scripts/media-operation-scope-engine.mjs";

const NOW = "2026-12-07T12:00:00.000Z";
const DOC_HASH = "b".repeat(64);
const EVIDENCE_HASH = "a".repeat(64);
const source = {
  id: "src-media-1", authorityTier: "independent_primary", reviewStatus: "verified",
  rights: { processingPermitted: true, automatedAccessPermitted: true, redistributionPermitted: "permitted",
    reviewedBy: "reviewer", reviewedAt: "2026-12-01T00:00:00.000Z", basis: "Reviewed source rights" }
};
function record(extra = {}) {
  const evidence = (assetId = "asset-1") => ({
    assetId, url: "https://rights.example/evidence", sha256: EVIDENCE_HASH,
    locator: "Rights record section 2", reviewer: "reviewer",
    basis: "Documented asset-level review", reviewedAt: "2026-12-01T00:00:00.000Z"
  });
  return {
    id: "doc-media-1", sourceId: source.id, assetId: "asset-1", mediaType: "image",
    url: "https://media.example/robot.jpg", sha256: DOC_HASH,
    rightsEvidence: {
      documentId: "doc-media-1", assetId: "asset-1", documentUrl: "https://media.example/robot.jpg",
      url: "https://rights.example/license", sha256: EVIDENCE_HASH, documentSha256: DOC_HASH,
      locator: "Licence terms section 1", evidenceKind: "official_asset_license",
      licenseId: "CC-BY-4.0",
      permissions: { automatedAccess: true, download: true, process: true, publicDisplay: true,
        redistribute: true, derivative: true, commercialUse: true },
      mediaOperationScope: Object.fromEntries(["commercial_display","host_storage","thumbnail","crop_resize","annotation","deep_zoom","video_embed"].map(op => [op,{...evidence(),permitted:true}])),
      rightsholderAuthority: {...evidence(),status:"verified"},
      thirdPartyRights: {...evidence(),status:"cleared"},
      securityReview: {status:"passed",assetId:"asset-1",contentSha256:DOC_HASH,malwareScanPassed:true,fileTypeVerified:true,scannedAt:"2026-12-06T00:00:00.000Z"}
    },
    ...extra
  };
}
const context = { attributionProvided: true, shareAlikeApplied: true, downloadAuthorizationConfirmed: true,
  commercialUse: true, embedProviderAuthorization: true, platformTermsReviewed: true };
const evaluate = (operation, overrides = {}) => evaluateMediaOperationScope({
  source, document: record(), operation, context: {...context,...overrides}, now: NOW
});

test("all seven media operations pass only with complete scoped evidence", () => {
  const matrix = evaluateMediaOperationMatrix({source,document:record(),contextByOperation:Object.fromEntries(
    ["commercial_display","host_storage","thumbnail","crop_resize","annotation","deep_zoom","video_embed"].map(op=>[op,context])
  ),now:NOW});
  assert.equal(matrix.decisions.length,7);
  assert.equal(matrix.counts.approved,1);
  assert.equal(matrix.counts.restricted,5);
  assert.equal(matrix.counts.quarantined,1);
  assert.equal(matrix.catalogMutationAllowed,false);
  assert.equal(matrix.publicationEligible,false);
});
test("commercial display requires explicit commercial context", () => {
  assert.equal(evaluate("commercial_display",{commercialUse:false}).reasonCodes[0],"COMMERCIAL_CONTEXT_NOT_CONFIRMED");
});
test("video embedding rejects image assets even when provider terms are cleared", () => {
  const result = evaluate("video_embed");
  assert.equal(result.reasonCodes[0],"VIDEO_ASSET_TYPE_REQUIRED");
});
test("video embedding requires provider authorization and reviewed terms for video assets", () => {
  const document = record({mediaType:"video",mimeType:"video/mp4"});
  const denied = evaluateMediaOperationScope({source,document,operation:"video_embed",context:{...context,embedProviderAuthorization:false},now:NOW});
  assert.equal(denied.reasonCodes[0],"VIDEO_EMBED_PROVIDER_TERMS_NOT_CLEARED");
  const allowed = evaluateMediaOperationScope({source,document,operation:"video_embed",context,now:NOW});
  assert.equal(allowed.status,"RESTRICTED");
});
test("missing operation permission fails closed", () => {
  const doc=record(); delete doc.rightsEvidence.mediaOperationScope.deep_zoom;
  const result=evaluateMediaOperationScope({source,document:doc,operation:"deep_zoom",context,now:NOW});
  assert.equal(result.reasonCodes[0],"MEDIA_OPERATION_SCOPE_EVIDENCE_INCOMPLETE");
});
test("permission evidence for another asset cannot be reused", () => {
  const doc=record(); doc.rightsEvidence.mediaOperationScope.thumbnail.assetId="asset-other";
  assert.equal(evaluateMediaOperationScope({source,document:doc,operation:"thumbnail",context,now:NOW}).reasonCodes[0],"MEDIA_OPERATION_SCOPE_EVIDENCE_INCOMPLETE");
});
test("unverified rights-holder authority blocks every operation", () => {
  const doc=record(); doc.rightsEvidence.rightsholderAuthority.status="pending";
  assert.equal(evaluateMediaOperationScope({source,document:doc,operation:"commercial_display",context,now:NOW}).reasonCodes[0],"RIGHTSHOLDER_AUTHORITY_NOT_VERIFIED");
});
test("uncleared third-party rights block every operation", () => {
  const doc=record(); doc.rightsEvidence.thirdPartyRights.status="unclear";
  assert.equal(evaluateMediaOperationScope({source,document:doc,operation:"thumbnail",context,now:NOW}).reasonCodes[0],"THIRD_PARTY_RIGHTS_NOT_CLEARED");
});
test("security review must match exact content hash", () => {
  const doc=record(); doc.rightsEvidence.securityReview.contentSha256="c".repeat(64);
  assert.equal(evaluateMediaOperationScope({source,document:doc,operation:"host_storage",context,now:NOW}).reasonCodes[0],"MEDIA_SECURITY_REVIEW_NOT_PASSED");
});
test("noncommercial licences block commercial display even when operation scope says yes", () => {
  const doc=record(); doc.rightsEvidence.licenseId="CC-BY-NC-4.0";
  const result=evaluateMediaOperationScope({source,document:doc,operation:"commercial_display",context,now:NOW});
  assert.equal(result.status,"QUARANTINED");
  assert.equal(result.reasonCodes[0],"NONCOMMERCIAL_LICENSE_CONFLICT");
});
test("ShareAlike conditions remain attached to derivative media operations", () => {
  const doc=record(); doc.rightsEvidence.licenseId="CC-BY-SA-4.0";
  const result=evaluateMediaOperationScope({source,document:doc,operation:"deep_zoom",context:{...context,shareAlikeApplied:false},now:NOW});
  assert.equal(result.reasonCodes[0],"SHAREALIKE_REQUIREMENT_UNMET");
});
test("unknown operation and invalid timestamp are rejected", () => {
  assert.equal(evaluate("raw_reupload").reasonCodes[0],"UNSUPPORTED_MEDIA_OPERATION");
  assert.equal(evaluateMediaOperationScope({source,document:record(),operation:"host_storage",context,now:"bad"}).reasonCodes[0],"INVALID_DECISION_TIMESTAMP");
});
test("future authority review is rejected", () => {
  const doc=record(); doc.rightsEvidence.rightsholderAuthority.reviewedAt="2027-01-01T00:00:00.000Z";
  assert.equal(evaluateMediaOperationScope({source,document:doc,operation:"host_storage",context,now:NOW}).reasonCodes[0],"RIGHTSHOLDER_AUTHORITY_REVIEW_FROM_FUTURE");
});
