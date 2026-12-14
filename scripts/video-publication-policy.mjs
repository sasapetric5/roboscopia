import { evaluateRightsDecision } from "./rights-decision-engine.mjs";

const VERSION = "1.0.0";
const HASH = /^[a-f0-9]{64}$/i;
const OPERATIONS = {
  video_embed: ["PUBLIC_DISPLAY"],
  video_download: ["DOWNLOAD"],
  video_upload: ["REDISTRIBUTE", "PUBLIC_DISPLAY"],
  video_republish: ["REDISTRIBUTE", "PUBLIC_DISPLAY"],
  video_edit: ["DOWNLOAD", "PROCESS", "DERIVATIVE"],
  video_monetize: ["PUBLIC_DISPLAY", "REDISTRIBUTE", "COMMERCIAL_USE"]
};

const fail = (code, message, operation) => ({
  policyVersion: VERSION, status: "QUARANTINED", operation,
  reasonCodes: [code], message, dependencyDecisions: [],
  publicationEligible: false, uploadPerformed: false,
  catalogMutationAllowed: false
});
const validDate = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const validHttps = value => {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; }
  catch { return false; }
};
const validEvidence = value => value && validHttps(value.url) && HASH.test(value.sha256 ?? "") &&
  typeof value.locator === "string" && value.locator.trim() &&
  typeof value.reviewer === "string" && value.reviewer.trim() &&
  typeof value.basis === "string" && value.basis.trim() && validDate(value.reviewedAt);

function validateAssetReviews(document, now, operation) {
  const rights = document.rightsEvidence ?? {};
  const authority = rights.rightsholderAuthority;
  if (!authority || authority.status !== "verified" || authority.assetId !== document.assetId || !validEvidence(authority)) {
    return ["RIGHTSHOLDER_AUTHORITY_NOT_VERIFIED"];
  }
  if (Date.parse(authority.reviewedAt) > Date.parse(now)) return ["RIGHTSHOLDER_AUTHORITY_REVIEW_FROM_FUTURE"];
  const thirdParty = rights.thirdPartyRights;
  if (!thirdParty || thirdParty.status !== "cleared" || thirdParty.assetId !== document.assetId || !validEvidence(thirdParty)) {
    return ["THIRD_PARTY_RIGHTS_NOT_CLEARED"];
  }
  if (Date.parse(thirdParty.reviewedAt) > Date.parse(now)) return ["THIRD_PARTY_RIGHTS_REVIEW_FROM_FUTURE"];
  const security = rights.securityReview;
  if (!security || security.status !== "passed" || security.assetId !== document.assetId ||
      security.contentSha256?.toLowerCase() !== document.sha256?.toLowerCase() ||
      security.malwareScanPassed !== true || security.fileTypeVerified !== true ||
      !validDate(security.scannedAt) || Date.parse(security.scannedAt) > Date.parse(now)) {
    return ["MEDIA_SECURITY_REVIEW_NOT_PASSED"];
  }
  if (operation !== "video_embed") {
    const audio = rights.audioRights;
    if (!audio || !["cleared", "no_third_party_audio"].includes(audio.status) ||
        audio.assetId !== document.assetId || !validEvidence(audio)) {
      return ["AUDIO_RIGHTS_NOT_CLEARED"];
    }
    if (operation === "video_monetize" && audio.status === "cleared" && audio.commercialUsePermitted !== true) {
      return ["AUDIO_COMMERCIAL_RIGHTS_NOT_CLEARED"];
    }
  }
  if (operation === "video_monetize") {
    const originality = rights.channelOriginalityAssessment;
    if (!originality || originality.status !== "passed" ||
        originality.meaningfulOriginalContribution !== true ||
        originality.nonRepetitive !== true || !validEvidence(originality)) {
      return ["CHANNEL_ORIGINALITY_ASSESSMENT_NOT_PASSED"];
    }
    if (Date.parse(originality.reviewedAt) > Date.parse(now)) return ["CHANNEL_ORIGINALITY_REVIEW_FROM_FUTURE"];
  }
  return [];
}

/**
 * Evaluates one video operation only. Embed permission is deliberately separate
 * from download, upload, republication, editing and monetization. This evaluator
 * never downloads, uploads, publishes, changes a catalogue or guarantees a
 * platform's copyright/monetization decision.
 */
export function evaluateVideoPublicationScope({
  source, document, operation, context = {}, now = new Date().toISOString()
} = {}) {
  const dependencies = OPERATIONS[operation];
  if (!dependencies) return fail("UNSUPPORTED_VIDEO_OPERATION", "The requested video operation is not recognized.", operation ?? null);
  if (!source || typeof source !== "object" || !document || typeof document !== "object") {
    return fail("MISSING_SOURCE_OR_DOCUMENT", "An exact source and video asset document are required.", operation);
  }
  if (!(document.mediaType === "video" || /^video\//i.test(document.mimeType ?? ""))) {
    return fail("VIDEO_ASSET_TYPE_REQUIRED", "This operation is restricted to assets explicitly identified as video.", operation);
  }
  if (!document.assetId || !HASH.test(document.sha256 ?? "")) {
    return fail("VIDEO_ASSET_IDENTITY_INCOMPLETE", "The video requires an exact asset ID and SHA-256.", operation);
  }
  if (!validDate(now)) return fail("INVALID_DECISION_TIMESTAMP", "A valid decision timestamp is required.", operation);
  const rights = document.rightsEvidence ?? {};
  const scoped = rights.videoOperationScope?.[operation];
  if (!scoped || scoped.permitted !== true || scoped.assetId !== document.assetId || !validEvidence(scoped)) {
    return fail("VIDEO_OPERATION_SCOPE_EVIDENCE_INCOMPLETE", "The exact video operation lacks valid asset-scoped permission evidence.", operation);
  }
  if (Date.parse(scoped.reviewedAt) > Date.parse(now)) {
    return fail("VIDEO_OPERATION_SCOPE_REVIEW_FROM_FUTURE", "The video operation permission review is dated in the future.", operation);
  }
  const reviewErrors = validateAssetReviews(document, now, operation);
  if (reviewErrors.length) {
    const messages = {
      RIGHTSHOLDER_AUTHORITY_NOT_VERIFIED: "Rights-holder authority is not verified for this exact video.",
      RIGHTSHOLDER_AUTHORITY_REVIEW_FROM_FUTURE: "Rights-holder authority review is dated in the future.",
      THIRD_PARTY_RIGHTS_NOT_CLEARED: "People, logos, trademarks and other third-party rights are not cleared.",
      THIRD_PARTY_RIGHTS_REVIEW_FROM_FUTURE: "Third-party rights review is dated in the future.",
      MEDIA_SECURITY_REVIEW_NOT_PASSED: "The exact video has not passed a matching malware and file-type review.",
      AUDIO_RIGHTS_NOT_CLEARED: "Audio has not been reviewed, including an explicit finding that no third-party audio is present.",
      AUDIO_COMMERCIAL_RIGHTS_NOT_CLEARED: "Audio rights do not explicitly permit commercial monetization.",
      CHANNEL_ORIGINALITY_ASSESSMENT_NOT_PASSED: "The channel-level originality and meaningful-contribution assessment is incomplete or failed.",
      CHANNEL_ORIGINALITY_REVIEW_FROM_FUTURE: "The channel originality assessment is dated in the future."
    };
    return fail(reviewErrors[0], messages[reviewErrors[0]], operation);
  }
  if (operation === "video_embed" &&
      (context.embedProviderAuthorization !== true || context.platformTermsReviewed !== true)) {
    return fail("VIDEO_EMBED_PROVIDER_TERMS_NOT_CLEARED", "Embedding requires provider authorization and reviewed platform terms; this does not authorize downloading or re-uploading.", operation);
  }
  if (operation === "video_monetize" && context.commercialUse !== true) {
    return fail("COMMERCIAL_CONTEXT_NOT_CONFIRMED", "The intended commercial monetization context must be explicitly confirmed.", operation);
  }

  const dependencyDecisions = dependencies.map(baseOperation => evaluateRightsDecision({
    source, document, operation: baseOperation,
    context: {
      ...context,
      ...(baseOperation === "COMMERCIAL_USE" ? { commercialUse: true } : {}),
      ...(baseOperation === "PUBLIC_DISPLAY" || baseOperation === "REDISTRIBUTE" || baseOperation === "DERIVATIVE"
        ? { attributionProvided: context.attributionProvided === true } : {})
    },
    now
  }));
  const blocked = dependencyDecisions.find(item => !["APPROVED", "RESTRICTED"].includes(item.status));
  if (blocked) {
    return {
      policyVersion: VERSION, status: "QUARANTINED", operation,
      reasonCodes: blocked.reasonCodes,
      message: "At least one underlying licence or source permission blocks this exact video operation.",
      dependencyDecisions, publicationEligible: false, uploadPerformed: false,
      catalogMutationAllowed: false
    };
  }
  const conditions = [...new Set(dependencyDecisions.flatMap(item => item.conditions ?? []))];
  return {
    policyVersion: VERSION, status: conditions.length ? "RESTRICTED" : "APPROVED",
    operation, reasonCodes: [], conditions, dependencyDecisions,
    message: operation === "video_embed"
      ? "Embedding passed its separate provider and rights checks; no download or upload permission is implied."
      : "The exact video operation passed asset, authority, third-party, audio, security and underlying licence checks.",
    asset: { assetId: document.assetId, sha256: document.sha256.toLowerCase() },
    publicationEligible: false, uploadPerformed: false,
    platformApprovalGuaranteed: false, catalogMutationAllowed: false
  };
}

export const VIDEO_PUBLICATION_POLICY_VERSION = VERSION;

export const VIDEO_PUBLICATION_OPERATIONS = Object.freeze(Object.keys(OPERATIONS));
