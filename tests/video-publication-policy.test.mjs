import test from "node:test";
import assert from "node:assert/strict";
import { evaluateVideoPublicationScope } from "../scripts/video-publication-policy.mjs";

const NOW = "2026-12-07T12:00:00.000Z";
const HASH = "b".repeat(64);
const EVIDENCE_HASH = "a".repeat(64);
const source = {
  id: "src-video-1", authorityTier: "independent_primary", reviewStatus: "verified",
  rights: { processingPermitted: true, automatedAccessPermitted: true, redistributionPermitted: "permitted",
    reviewedBy: "reviewer", reviewedAt: "2026-12-01T00:00:00.000Z", basis: "Reviewed source rights" }
};
const evidence = (assetId = "video-1") => ({
  assetId, url: "https://rights.example/evidence", sha256: EVIDENCE_HASH,
  locator: "Permission clause 2", reviewer: "reviewer",
  basis: "Explicit operation-level review", reviewedAt: "2026-12-01T00:00:00.000Z"
});
function video(extra = {}) {
  return {
    id: "doc-video-1", sourceId: source.id, assetId: "video-1",
    mediaType: "video", mimeType: "video/mp4", url: "https://media.example/robot.mp4", sha256: HASH,
    rightsEvidence: {
      documentId: "doc-video-1", assetId: "video-1", documentUrl: "https://media.example/robot.mp4",
      url: "https://rights.example/license", sha256: EVIDENCE_HASH, documentSha256: HASH,
      locator: "Licence terms section 1", evidenceKind: "official_asset_license", licenseId: "CC-BY-4.0",
      permissions: { automatedAccess: true, download: true, process: true, publicDisplay: true,
        redistribute: true, derivative: true, commercialUse: true },
      videoOperationScope: Object.fromEntries(["video_embed","video_download","video_upload","video_republish","video_edit","video_monetize"].map(op => [op,{...evidence(),permitted:true}])),
      rightsholderAuthority: {...evidence(),status:"verified"},
      thirdPartyRights: {...evidence(),status:"cleared"},
      audioRights: {...evidence(),status:"cleared",commercialUsePermitted:true},
      securityReview: {status:"passed",assetId:"video-1",contentSha256:HASH,malwareScanPassed:true,fileTypeVerified:true,scannedAt:"2026-12-06T00:00:00.000Z"},
      channelOriginalityAssessment: {...evidence(),status:"passed",meaningfulOriginalContribution:true,nonRepetitive:true}
    },
    ...extra
  };
}
const context = { attributionProvided:true, downloadAuthorizationConfirmed:true, commercialUse:true,
  shareAlikeApplied:true, embedProviderAuthorization:true, platformTermsReviewed:true };
const evaluate = (operation, overrides = {}, doc = video()) =>
  evaluateVideoPublicationScope({source,document:doc,operation,context:{...context,...overrides},now:NOW});

test("video embed approval does not imply download or upload permission", () => {
  const embed = evaluate("video_embed");
  assert.equal(embed.status,"RESTRICTED");
  assert.equal(embed.publicationEligible,false);
  assert.equal(embed.uploadPerformed,false);
  const upload = evaluate("video_upload");
  assert.equal(upload.status,"RESTRICTED");
  assert.equal(upload.operation,"video_upload");
});
test("video-only operations reject an image even when all permission evidence exists", () => {
  const doc=video({mediaType:"image",mimeType:"image/jpeg"});
  assert.equal(evaluate("video_upload",{},doc).reasonCodes[0],"VIDEO_ASSET_TYPE_REQUIRED");
});
test("upload and republication require explicit operation evidence and redistribution permission", () => {
  const doc=video(); doc.rightsEvidence.videoOperationScope.video_upload.permitted=false;
  assert.equal(evaluate("video_upload",{},doc).reasonCodes[0],"VIDEO_OPERATION_SCOPE_EVIDENCE_INCOMPLETE");
  const blockedDoc=video(); blockedDoc.rightsEvidence.permissions.redistribute=false;
  assert.equal(evaluate("video_republish",{},blockedDoc).reasonCodes[0],"OPERATION_NOT_EXPLICITLY_PERMITTED");
});
test("download requires download authorization in addition to operation scope", () => {
  assert.equal(evaluate("video_download",{downloadAuthorizationConfirmed:false}).reasonCodes[0],"DOWNLOAD_AUTHORIZATION_NOT_CONFIRMED");
});
test("editing requires derivative rights and preserves ShareAlike conditions", () => {
  const doc=video(); doc.rightsEvidence.licenseId="CC-BY-SA-4.0";
  const denied=evaluate("video_edit",{shareAlikeApplied:false},doc);
  assert.equal(denied.reasonCodes[0],"SHAREALIKE_REQUIREMENT_UNMET");
  assert.equal(evaluate("video_edit",{},doc).status,"RESTRICTED");
});
test("upload and editing require a positive audio assessment", () => {
  const doc=video(); delete doc.rightsEvidence.audioRights;
  assert.equal(evaluate("video_upload",{},doc).reasonCodes[0],"AUDIO_RIGHTS_NOT_CLEARED");
});
test("monetization requires commercial audio rights and a passed originality assessment", () => {
  const doc=video(); doc.rightsEvidence.audioRights.commercialUsePermitted=false;
  assert.equal(evaluate("video_monetize",{},doc).reasonCodes[0],"AUDIO_COMMERCIAL_RIGHTS_NOT_CLEARED");
  const other=video(); other.rightsEvidence.channelOriginalityAssessment.status="pending";
  assert.equal(evaluate("video_monetize",{},other).reasonCodes[0],"CHANNEL_ORIGINALITY_ASSESSMENT_NOT_PASSED");
});
test("monetization requires explicit commercial context", () => {
  assert.equal(evaluate("video_monetize",{commercialUse:false}).reasonCodes[0],"COMMERCIAL_CONTEXT_NOT_CONFIRMED");
});
test("third-party rights and security failures quarantine video operations", () => {
  const doc=video(); doc.rightsEvidence.thirdPartyRights.status="unclear";
  assert.equal(evaluate("video_upload",{},doc).reasonCodes[0],"THIRD_PARTY_RIGHTS_NOT_CLEARED");
  const other=video(); other.rightsEvidence.securityReview.contentSha256="c".repeat(64);
  assert.equal(evaluate("video_download",{},other).reasonCodes[0],"MEDIA_SECURITY_REVIEW_NOT_PASSED");
});
test("embedding requires provider authorization and does not require a reupload grant", () => {
  assert.equal(evaluate("video_embed",{embedProviderAuthorization:false}).reasonCodes[0],"VIDEO_EMBED_PROVIDER_TERMS_NOT_CLEARED");
});
test("unknown operation fails closed and no result can trigger publication", () => {
  const result=evaluate("video_auto_upload");
  assert.equal(result.reasonCodes[0],"UNSUPPORTED_VIDEO_OPERATION");
  assert.equal(result.publicationEligible,false);
  assert.equal(result.uploadPerformed,false);
});
