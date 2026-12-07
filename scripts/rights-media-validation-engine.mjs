/**
 * ROBOSCOPIA Rights & Media Validation Engine
 *
 * Asset-level, fail-closed rights triage for text, images and video.
 * Detection/classification metadata is never treated as a license or permission.
 * This module does not fetch, download, inspect copyrighted payloads, or publish.
 */
const POLICY_VERSION = "1.0.0";
const MEDIA_TYPES = new Set(["TEXT", "IMAGE", "VIDEO"]);
const OPERATIONS = new Set([
  "DISCOVER", "ACCESS", "DOWNLOAD", "PROCESS", "STORE",
  "DISPLAY", "EMBED", "REDISTRIBUTE", "DERIVATIVE", "COMMERCIAL_USE"
]);
const HASH = /^[a-f0-9]{64}$/i;

function quarantine(code, message, mediaType, operation) {
  return {
    policyVersion: POLICY_VERSION, status: "QUARANTINED", mediaType: mediaType ?? null,
    operation: operation ?? null, reasonCodes: [code], message,
    conditions: [], catalogMutationAllowed: false
  };
}
function validHttps(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}
function nonEmpty(value) { return typeof value === "string" && value.trim().length > 0; }
function validDate(value) { return typeof value === "string" && Number.isFinite(Date.parse(value)); }

/**
 * Required input:
 * { source:{id,reviewStatus}, asset:{id,sourceId,mediaType,url,sha256,rightsEvidence},
 *   operation, context:{...}, now }
 *
 * rightsEvidence is bound to this exact asset ID/hash and contains an explicit
 * per-operation decision: permissions[operation] = true | false.
 * false is PROHIBITED only when evidence.decisionBasis is documented and
 * evidence itself is verified; absent/ambiguous evidence remains QUARANTINED.
 */
export function evaluateMediaRightsDecision({
  source, asset, operation, context = {}, now = new Date().toISOString()
} = {}) {
  const mediaType = asset?.mediaType;
  if (!OPERATIONS.has(operation)) return quarantine("UNSUPPORTED_OPERATION", "The requested operation is not recognized.", mediaType, operation);
  if (!MEDIA_TYPES.has(mediaType)) return quarantine("UNSUPPORTED_MEDIA_TYPE", "Media type must be TEXT, IMAGE or VIDEO.", mediaType, operation);
  if (!source || !asset || !nonEmpty(source.id) || !nonEmpty(asset.id) || asset.sourceId !== source.id) {
    return quarantine("SOURCE_ASSET_ID_MISMATCH", "A source and asset with matching canonical IDs are required.", mediaType, operation);
  }
  if (!validDate(now)) return quarantine("INVALID_DECISION_TIMESTAMP", "A valid decision timestamp is required.", mediaType, operation);
  if (source.reviewStatus !== "verified") return quarantine("SOURCE_NOT_VERIFIED", "The source has not passed its review gate.", mediaType, operation);
  if (!validHttps(asset.url) || !HASH.test(asset.sha256 ?? "")) {
    return quarantine("ASSET_IDENTITY_INCOMPLETE", "The exact asset requires an HTTPS locator and SHA-256 identity.", mediaType, operation);
  }
  const evidence = asset.rightsEvidence;
  if (!evidence || typeof evidence !== "object") return quarantine("ASSET_RIGHTS_EVIDENCE_MISSING", "No asset-scoped rights evidence is available.", mediaType, operation);
  if (evidence.assetId !== asset.id || evidence.assetSha256?.toLowerCase() !== asset.sha256.toLowerCase() ||
      evidence.mediaType !== mediaType || evidence.assetUrl !== asset.url) {
    return quarantine("ASSET_RIGHTS_SCOPE_MISMATCH", "Rights evidence does not identify this exact media asset, type, URL and hash.", mediaType, operation);
  }
  if (!validHttps(evidence.evidenceUrl) || !HASH.test(evidence.evidenceSha256 ?? "") ||
      !nonEmpty(evidence.locator) || !nonEmpty(evidence.evidenceKind) ||
      !nonEmpty(evidence.reviewedBy) || !validDate(evidence.reviewedAt) ||
      !nonEmpty(evidence.decisionBasis)) {
    return quarantine("RIGHTS_EVIDENCE_PROVENANCE_INCOMPLETE", "Rights evidence requires its own URL, hash, locator, type, reviewer, date and documented basis.", mediaType, operation);
  }
  if (Date.parse(evidence.reviewedAt) > Date.parse(now)) return quarantine("RIGHTS_REVIEW_FROM_FUTURE", "The rights review date is in the future.", mediaType, operation);
  if (evidence.revokedAt != null) {
    if (!validDate(evidence.revokedAt)) return quarantine("REVOCATION_DATE_INVALID", "The revocation date is invalid.", mediaType, operation);
    if (Date.parse(evidence.revokedAt) <= Date.parse(now)) return quarantine("RIGHTS_REVOKED", "The rights evidence has been revoked.", mediaType, operation);
  }
  // If an optional validity boundary is supplied, it must be a valid
  // timestamp. Empty strings and malformed values must not silently behave
  // like an omitted restriction.
  if (evidence.validFrom != null && !validDate(evidence.validFrom)) {
    return quarantine("RIGHTS_VALIDITY_DATE_INVALID", "The rights validFrom timestamp is invalid.", mediaType, operation);
  }
  if (evidence.validUntil != null && !validDate(evidence.validUntil)) {
    return quarantine("RIGHTS_VALIDITY_DATE_INVALID", "The rights validUntil timestamp is invalid.", mediaType, operation);
  }
  if (evidence.validFrom != null && evidence.validUntil != null &&
      Date.parse(evidence.validFrom) > Date.parse(evidence.validUntil)) {
    return quarantine("RIGHTS_VALIDITY_INTERVAL_INVALID", "The rights validity interval ends before it begins.", mediaType, operation);
  }
  if (evidence.validFrom != null && Date.parse(evidence.validFrom) > Date.parse(now)) {
    return quarantine("RIGHTS_NOT_YET_VALID", "The rights evidence is not yet valid.", mediaType, operation);
  }
  if (evidence.validUntil != null && Date.parse(evidence.validUntil) < Date.parse(now)) {
    return quarantine("RIGHTS_EXPIRED", "The rights evidence has expired.", mediaType, operation);
  }

  const permission = evidence.permissions?.[operation];
  if (permission === false && evidence.decisionVerified === true) {
    return {
      policyVersion: POLICY_VERSION, status: "PROHIBITED", mediaType, operation,
      reasonCodes: ["EXPLICIT_OPERATION_PROHIBITION"],
      message: "Reviewed rights evidence explicitly prohibits this operation.",
      conditions: [], evidence: { sourceId: source.id, assetId: asset.id, evidenceSha256: evidence.evidenceSha256.toLowerCase(), reviewedBy: evidence.reviewedBy.trim(), reviewedAt: new Date(evidence.reviewedAt).toISOString() },
      catalogMutationAllowed: false
    };
  }
  if (permission === true && evidence.decisionVerified !== true) {
    return quarantine("RIGHTS_GRANT_NOT_VERIFIED", "An explicit permission is not sufficient until the rights decision itself has been verified.", mediaType, operation);
  }
  if (permission !== true) return quarantine("OPERATION_PERMISSION_UNKNOWN", "No verified explicit permission exists for this operation; absence is not treated as a prohibition.", mediaType, operation);
  if (context.commercialContext === true && evidence.commercialUseAllowed !== true) {
    return quarantine("COMMERCIAL_CONTEXT_NOT_AUTHORIZED", "Permission for the requested operation does not by itself authorize use in a commercial context.", mediaType, operation);
  }

  if (context.isDerivative === true && operation !== "DERIVATIVE") {
    return quarantine("DERIVATIVE_OPERATION_REQUIRED", "Crops, thumbnails, previews and other transformed media must pass the derivative-use gate; display permission alone is insufficient.", mediaType, operation);
  }

  const conditions = [];
  if (["DISPLAY", "REDISTRIBUTE", "DERIVATIVE"].includes(operation) && evidence.attributionRequired === true) {
    if (context.attributionProvided !== true) return quarantine("ATTRIBUTION_REQUIRED", "Required attribution has not been supplied.", mediaType, operation);
    conditions.push("PRESERVE_ATTRIBUTION");
  }
  if (operation === "COMMERCIAL_USE" && evidence.commercialUseAllowed !== true) {
    return quarantine("COMMERCIAL_SCOPE_NOT_CONFIRMED", "Commercial use is not explicitly covered by the evidence.", mediaType, operation);
  }
  if (operation === "DERIVATIVE" && evidence.derivativesAllowed !== true) {
    return quarantine("DERIVATIVE_SCOPE_NOT_CONFIRMED", "Adaptation or derivative use is not explicitly covered.", mediaType, operation);
  }
  if (evidence.shareAlikeRequired === true && context.isDerivative === true &&
      ["DERIVATIVE", "REDISTRIBUTE"].includes(operation)) {
    if (context.shareAlikeApplied !== true) {
      return quarantine("SHARE_ALIKE_CONDITION_NOT_MET", "A derivative under ShareAlike terms must retain the required compatible licence.", mediaType, operation);
    }
    conditions.push("PRESERVE_SHARE_ALIKE");
  }
  if (mediaType === "VIDEO" && operation === "EMBED" && context.platformEmbedTermsReviewed !== true) {
    return quarantine("VIDEO_EMBED_TERMS_NOT_REVIEWED", "Video embedding requires review of the platform's applicable embed terms.", mediaType, operation);
  }
  if (mediaType === "VIDEO" && operation === "DOWNLOAD" && context.downloadAuthorizationConfirmed !== true) {
    return quarantine("VIDEO_DOWNLOAD_NOT_CONFIRMED", "Permission to embed or view a video does not authorize downloading it.", mediaType, operation);
  }
  if (mediaType === "IMAGE" && operation === "DERIVATIVE" && evidence.derivativesAllowed !== true) {
    return quarantine("IMAGE_ADAPTATION_NOT_CONFIRMED", "Image editing, cropping or other adaptation is not explicitly covered.", mediaType, operation);
  }
  if (mediaType === "TEXT" && operation === "REDISTRIBUTE" && context.fullTextRepublicationReviewed !== true) {
    return quarantine("TEXT_REPUBLICATION_NOT_REVIEWED", "Permission to extract facts or quote does not establish permission to republish full text.", mediaType, operation);
  }

  return {
    policyVersion: POLICY_VERSION, status: conditions.length ? "RESTRICTED" : "APPROVED",
    mediaType, operation, reasonCodes: [],
    message: conditions.length ? "Permitted only while all listed conditions are preserved." : "This operation is explicitly permitted for the exact reviewed asset.",
    conditions,
    evidence: { sourceId: source.id, assetId: asset.id, evidenceSha256: evidence.evidenceSha256.toLowerCase(), reviewedBy: evidence.reviewedBy.trim(), reviewedAt: new Date(evidence.reviewedAt).toISOString() },
    catalogMutationAllowed: false
  };
}

export const RIGHTS_MEDIA_POLICY_VERSION = POLICY_VERSION;
