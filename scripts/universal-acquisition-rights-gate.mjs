import { evaluateRightsDecision } from "./rights-decision-engine.mjs";
import { evaluateMediaOperationScope } from "./media-operation-scope-engine.mjs";

const VERSION = "1.0.0";
const MEDIA_TYPES = new Set(["text", "image", "video", "pdf"]);
const HASH = /^[a-f0-9]{64}$/i;
const https = value => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
};
const validDate = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const fail = (stage, code, message, mediaType = null) => ({
  schemaVersion: VERSION, status: "QUARANTINED", stage, mediaType,
  reasonCodes: [code], message, downloadPermitted: false,
  storagePermitted: false, publicationEligible: false, catalogMutationAllowed: false
});

/**
 * Mandatory pre-network gate. This is the only supported authorization entry
 * point for automated acquisition of text, images, video and PDF documents.
 * It does not perform network requests or infer permission from public access,
 * a provider label, an SPDX identifier, or robots.txt alone.
 */
export function evaluateAcquisitionPreflight({
  source, document, mediaType, context = {}, now = new Date().toISOString()
} = {}) {
  if (!MEDIA_TYPES.has(mediaType)) return fail("PRE_DOWNLOAD", "UNSUPPORTED_MEDIA_TYPE", "Only text, image, video and PDF acquisitions are supported.", mediaType ?? null);
  if (!source || !document || typeof source !== "object" || typeof document !== "object") {
    return fail("PRE_DOWNLOAD", "SOURCE_AND_DOCUMENT_REQUIRED", "Canonical source and exact document records are required.", mediaType);
  }
  if (!document.id || document.sourceId !== source.id || !https(document.url) ||
      !https(document.canonicalUrl) || document.url !== document.canonicalUrl) {
    return fail("PRE_DOWNLOAD", "CANONICAL_DOCUMENT_BINDING_INVALID", "The candidate URL must exactly match the HTTPS canonical URL of its registered document.", mediaType);
  }
  if (document.mediaType && document.mediaType !== mediaType) {
    return fail("PRE_DOWNLOAD", "MEDIA_TYPE_MISMATCH", "The declared media type does not match the registered document.", mediaType);
  }
  if (!validDate(now)) return fail("PRE_DOWNLOAD", "INVALID_DECISION_TIMESTAMP", "A valid decision timestamp is required.", mediaType);
  if (context.robotsAllowed !== true) return fail("PRE_DOWNLOAD", "ROBOTS_POLICY_NOT_CLEARED", "A positive robots-policy result is required before automated access.", mediaType);
  if (context.commercialUse !== true && context.commercialUse !== false) {
    return fail("PRE_DOWNLOAD", "INTENDED_USE_NOT_DECLARED", "The intended commercial or non-commercial use must be explicitly declared.", mediaType);
  }

  if (source.rights?.automatedAccessPermitted !== true) {
    return fail("PRE_DOWNLOAD", "SOURCE_AUTOMATED_ACCESS_NOT_PERMITTED",
      "The registered source does not permit automated access/download; a public URL or processing licence cannot override this restriction.", mediaType);
  }
  const terms = source.rights?.accessTermsReview;
  if (!terms || terms.status !== "verified" || terms.automatedDownloadPermitted !== true ||
      terms.sourceUrl !== source.url || !https(terms.evidenceUrl) || !HASH.test(terms.evidenceSha256 ?? "") ||
      !terms.locator?.trim?.() || !terms.reviewer?.trim?.() || !terms.basis?.trim?.() ||
      !validDate(terms.reviewedAt) || Date.parse(terms.reviewedAt) > Date.parse(now)) {
    return fail("PRE_DOWNLOAD", "ACCESS_TERMS_NOT_CLEARED_FOR_AUTOMATED_DOWNLOAD",
      "The exact source's current access terms need traceable review explicitly permitting automated download.", mediaType);
  }

  const decision = evaluateRightsDecision({
    source,
    document: { ...document, sourceId: source.id },
    operation: "DOWNLOAD",
    context: { ...context, robotsAllowed: true, downloadAuthorizationConfirmed: true },
    now
  });
  if (!["APPROVED", "RESTRICTED"].includes(decision.status)) {
    return {
      schemaVersion: VERSION, status: "QUARANTINED", stage: "PRE_DOWNLOAD", mediaType,
      reasonCodes: decision.reasonCodes, message: decision.message,
      rightsDecision: decision, downloadPermitted: false, storagePermitted: false,
      publicationEligible: false, catalogMutationAllowed: false
    };
  }
  return {
    schemaVersion: VERSION, status: decision.status, stage: "PRE_DOWNLOAD", mediaType,
    reasonCodes: [], message: "Pre-download checks passed. The caller may request this exact registered URL, subject to redirect, size, MIME and rate-limit controls.",
    rightsDecision: decision, downloadPermitted: true, storagePermitted: false,
    publicationEligible: false, catalogMutationAllowed: false
  };
}

/**
 * Mandatory post-download gate. A successful preflight is not permission to
 * publish. Exact bytes must be hashed and security-scanned; image/video assets
 * additionally require asset-scoped rights-holder and third-party clearance.
 */
export function evaluateAcquiredAsset({
  source, document, mediaType, context = {}, now = new Date().toISOString()
} = {}) {
  if (!MEDIA_TYPES.has(mediaType) || !source || !document) {
    return fail("POST_DOWNLOAD", "ACQUIRED_ASSET_CONTEXT_INVALID", "A supported media type, source and acquired document are required.", mediaType ?? null);
  }
  if (!HASH.test(document.sha256 ?? "") || !document.assetId) {
    return fail("POST_DOWNLOAD", "ACQUIRED_ASSET_IDENTITY_MISSING", "The acquired bytes require an asset ID and SHA-256 hash.", mediaType);
  }
  const security = document.securityReview;
  if (!security || security.status !== "passed" || security.assetId !== document.assetId ||
      security.contentSha256?.toLowerCase() !== document.sha256.toLowerCase() ||
      security.malwareScanPassed !== true || security.fileTypeVerified !== true ||
      !validDate(security.scannedAt) || Date.parse(security.scannedAt) > Date.parse(now)) {
    return fail("POST_DOWNLOAD", "ASSET_SECURITY_REVIEW_NOT_PASSED", "The exact acquired bytes must pass matching malware and file-type checks before storage.", mediaType);
  }

  if (mediaType === "image" || mediaType === "video") {
    const decision = evaluateMediaOperationScope({
      source,
      document: { ...document, mediaType },
      operation: "host_storage",
      context: { ...context, downloadAuthorizationConfirmed: true },
      now
    });
    if (!["APPROVED", "RESTRICTED"].includes(decision.status)) {
      return {
        schemaVersion: VERSION, status: "QUARANTINED", stage: "POST_DOWNLOAD", mediaType,
        reasonCodes: decision.reasonCodes, message: decision.message,
        mediaRightsDecision: decision, downloadPermitted: false, storagePermitted: false,
        publicationEligible: false, catalogMutationAllowed: false
      };
    }
    return {
      schemaVersion: VERSION, status: decision.status, stage: "POST_DOWNLOAD", mediaType,
      reasonCodes: [], message: "The acquired media passed exact-asset security, authority, third-party and storage-scope checks.",
      mediaRightsDecision: decision, downloadPermitted: true, storagePermitted: true,
      publicationEligible: false, catalogMutationAllowed: false
    };
  }

  const decision = evaluateRightsDecision({
    source,
    document: { ...document, sourceId: source.id },
    operation: "PROCESS",
    context: { ...context, commercialUse: context.commercialUse === true },
    now
  });
  if (!["APPROVED", "RESTRICTED"].includes(decision.status)) {
    return {
      schemaVersion: VERSION, status: "QUARANTINED", stage: "POST_DOWNLOAD", mediaType,
      reasonCodes: decision.reasonCodes, message: decision.message,
      rightsDecision: decision, downloadPermitted: true, storagePermitted: false,
      publicationEligible: false, catalogMutationAllowed: false
    };
  }
  return {
    schemaVersion: VERSION, status: decision.status, stage: "POST_DOWNLOAD", mediaType,
    reasonCodes: [], message: "The acquired text/PDF passed exact-byte security and processing-rights checks.",
    rightsDecision: decision, downloadPermitted: true, storagePermitted: true,
    publicationEligible: false, catalogMutationAllowed: false
  };
}

export const UNIVERSAL_ACQUISITION_GATE_VERSION = VERSION;
