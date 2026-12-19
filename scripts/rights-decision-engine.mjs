/**
 * ROBOSCOPIA Rights Decision Engine
 *
 * Pure, fail-closed evaluation of one operation against one exact document/asset.
 * This module does not fetch resources, mutate registries, verify factual claims,
 * or infer permissions from a domain name or SPDX identifier alone.
 */

const POLICY_VERSION = "1.0.0";
const OPERATIONS = new Set([
  "AUTOMATED_ACCESS",
  "DOWNLOAD",
  "PROCESS",
  "PUBLIC_DISPLAY",
  "REDISTRIBUTE",
  "DERIVATIVE",
  "COMMERCIAL_USE"
]);
const PRIMARY_AUTHORITIES = new Set(["manufacturer_primary", "independent_primary"]);
const LICENSES = new Set([
  "CC0-1.0",
  "CC-BY-4.0",
  "CC-BY-SA-4.0",
  "CC-BY-NC-4.0",
  "CC-BY-NC-SA-4.0",
  "CC-BY-ND-4.0",
  "CC-BY-NC-ND-4.0",
  "MIT"
]);
const SHA256 = /^[a-f0-9]{64}$/i;
const PERMISSION_KEYS = {
  AUTOMATED_ACCESS: "automatedAccess",
  DOWNLOAD: "download",
  PROCESS: "process",
  PUBLIC_DISPLAY: "publicDisplay",
  REDISTRIBUTE: "redistribute",
  DERIVATIVE: "derivative",
  COMMERCIAL_USE: "commercialUse"
};

function result(status, code, message, operation, conditions = []) {
  return {
    policyVersion: POLICY_VERSION,
    status,
    operation,
    reasonCodes: code ? [code] : [],
    message,
    conditions,
    catalogMutationAllowed: false
  };
}

function validHttps(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validTimestamp(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Evaluate whether one operation is permitted for one exact document or asset.
 *
 * Required evidence is deliberately strict:
 * - canonical source review and source-level processing decision;
 * - evidence tied to the exact document and, where relevant, exact asset;
 * - a verifiable evidence URL, hash and locator;
 * - explicit operation permission (not inferred from SPDX);
 * - applicable license conditions.
 */
export function evaluateRightsDecision({
  source,
  document,
  operation,
  context = {},
  now = new Date().toISOString()
} = {}) {
  if (!OPERATIONS.has(operation)) {
    return result("QUARANTINED", "UNSUPPORTED_OPERATION", "The requested operation is not recognized.", operation ?? null);
  }
  if (!source || typeof source !== "object" || !document || typeof document !== "object") {
    return result("QUARANTINED", "MISSING_SOURCE_OR_DOCUMENT", "A source record and document record are required.", operation);
  }
  if (!hasText(source.id) || !hasText(document.id) || document.sourceId !== source.id) {
    return result("QUARANTINED", "SOURCE_DOCUMENT_ID_MISMATCH", "The document must reference the exact canonical source ID.", operation);
  }
  if (!validTimestamp(now)) {
    return result("QUARANTINED", "INVALID_DECISION_TIMESTAMP", "A valid decision timestamp is required.", operation);
  }
  if (source.reviewStatus !== "verified") {
    return result("QUARANTINED", "SOURCE_NOT_VERIFIED", "The canonical source has not passed its review gate.", operation);
  }
  if (!PRIMARY_AUTHORITIES.has(source.authorityTier)) {
    return result("QUARANTINED", "SOURCE_AUTHORITY_NOT_APPROVED", "The source is not classified as an approved primary authority.", operation);
  }

  const sourceRights = source.rights;
  if (typeof sourceRights?.processingPermitted !== "boolean" ||
      !hasText(sourceRights.reviewedBy) ||
      !validTimestamp(sourceRights.reviewedAt) ||
      !hasText(sourceRights.basis)) {
    return result("QUARANTINED", "SOURCE_RIGHTS_REVIEW_INCOMPLETE", "Canonical source rights review and its provenance are required.", operation);
  }
  if (["PROCESS", "DOWNLOAD"].includes(operation) && sourceRights.processingPermitted !== true) {
    return result("QUARANTINED", "SOURCE_PROCESSING_NOT_PERMITTED", "The canonical source record does not permit processing.", operation);
  }
  if (["AUTOMATED_ACCESS", "DOWNLOAD"].includes(operation) && sourceRights.automatedAccessPermitted !== true) {
    return result("QUARANTINED", "SOURCE_AUTOMATED_ACCESS_NOT_PERMITTED", "The canonical source record does not permit automated access or download.", operation);
  }
  if (Date.parse(sourceRights.reviewedAt) > Date.parse(now)) {
    return result("QUARANTINED", "SOURCE_RIGHTS_REVIEW_FROM_FUTURE", "The source rights review timestamp is in the future.", operation);
  }

  const evidence = document.rightsEvidence;
  if (!evidence || typeof evidence !== "object") {
    return result("QUARANTINED", "LICENSE_EVIDENCE_MISSING", "A document-scoped rights evidence record is required; an SPDX label alone is insufficient.", operation);
  }
  if (evidence.documentId !== document.id || evidence.assetId !== (document.assetId ?? undefined)) {
    return result("QUARANTINED", "RIGHTS_EVIDENCE_SCOPE_MISMATCH", "Rights evidence does not match the exact document and asset.", operation);
  }
  if (["AUTOMATED_ACCESS", "DOWNLOAD"].includes(operation)) {
    if (!validHttps(document.url) || evidence.documentUrl !== document.url) {
      return result("QUARANTINED", "RIGHTS_EVIDENCE_DOCUMENT_URL_MISMATCH", "Automated access and download authorization must be bound to the exact canonical document URL.", operation);
    }
  } else {
    if (!SHA256.test(document.sha256 ?? "")) {
      return result("QUARANTINED", "DOCUMENT_CONTENT_HASH_MISSING", "The exact document or asset must have its own SHA-256 identity.", operation);
    }
    if (typeof evidence.documentSha256 !== "string" ||
        evidence.documentSha256.toLowerCase() !== document.sha256.toLowerCase()) {
      return result("QUARANTINED", "DOCUMENT_CONTENT_HASH_MISMATCH", "The rights evidence is not bound to the exact document or asset hash.", operation);
    }
  }
  if (!validHttps(evidence.url) || !SHA256.test(evidence.sha256 ?? "") ||
      !hasText(evidence.locator) || !hasText(evidence.evidenceKind)) {
    return result("QUARANTINED", "RIGHTS_EVIDENCE_PROVENANCE_INCOMPLETE", "Rights evidence requires an HTTPS evidence URL, SHA-256, locator and evidence type.", operation);
  }
  if (!LICENSES.has(evidence.licenseId)) {
    return result("QUARANTINED", "LICENSE_NOT_RECOGNIZED", "The license identifier is unsupported or missing; no permission is inferred.", operation);
  }
  if (evidence.revokedAt != null) {
    if (!validTimestamp(evidence.revokedAt)) {
      return result("QUARANTINED", "RIGHTS_REVOCATION_DATE_INVALID", "The recorded revocation date is invalid; rights cannot be treated as active.", operation);
    }
    if (Date.parse(evidence.revokedAt) <= Date.parse(now)) {
      return result("QUARANTINED", "RIGHTS_REVOKED", "The recorded rights evidence has been revoked.", operation);
    }
  }
  if (evidence.validFrom && (!validTimestamp(evidence.validFrom) || Date.parse(evidence.validFrom) > Date.parse(now))) {
    return result("QUARANTINED", "RIGHTS_NOT_YET_VALID", "The rights evidence is not yet valid.", operation);
  }
  if (evidence.validUntil && (!validTimestamp(evidence.validUntil) || Date.parse(evidence.validUntil) < Date.parse(now))) {
    return result("QUARANTINED", "RIGHTS_EXPIRED", "The rights evidence has expired.", operation);
  }

  const permissionKey = PERMISSION_KEYS[operation];
  if (evidence.permissions?.[permissionKey] !== true) {
    return result("QUARANTINED", "OPERATION_NOT_EXPLICITLY_PERMITTED", "The evidence does not explicitly permit this operation.", operation);
  }

  if (operation === "REDISTRIBUTE" && sourceRights.redistributionPermitted !== "permitted") {
    return result("QUARANTINED", "SOURCE_REDISTRIBUTION_NOT_PERMITTED", "The canonical source record does not permit redistribution.", operation);
  }
  const licenseId = evidence.licenseId;
  const conditions = [];
  const requiresAttribution = licenseId.startsWith("CC-BY-") || licenseId === "CC-BY-4.0";
  const isNc = licenseId.includes("-NC-");
  const isNd = licenseId.includes("-ND-");
  const isSa = licenseId.includes("-SA-");

  if (requiresAttribution && ["PUBLIC_DISPLAY", "REDISTRIBUTE", "DERIVATIVE"].includes(operation)) {
    if (context.attributionProvided !== true) {
      return result("QUARANTINED", "ATTRIBUTION_REQUIREMENT_UNMET", "This Creative Commons license requires attribution for the requested sharing or adaptation.", operation);
    }
    conditions.push("ATTRIBUTION_REQUIRED");
  }
  if (isNc && (operation === "COMMERCIAL_USE" || context.commercialUse !== false)) {
    return result("QUARANTINED", "NONCOMMERCIAL_LICENSE_CONFLICT", "The license does not permit the requested commercial use.", operation);
  }
  if (isNd && operation === "DERIVATIVE") {
    return result("QUARANTINED", "NO_DERIVATIVES_LICENSE_CONFLICT", "The license does not permit distribution of adapted material.", operation);
  }
  if (isSa && operation === "DERIVATIVE") {
    if (context.shareAlikeApplied !== true) {
      return result("QUARANTINED", "SHAREALIKE_REQUIREMENT_UNMET", "The adapted material must be shared under the required compatible ShareAlike terms.", operation);
    }
    conditions.push("SHAREALIKE_REQUIRED");
  }
  if (operation === "AUTOMATED_ACCESS" && context.robotsAllowed !== true) {
    return result("QUARANTINED", "AUTOMATED_ACCESS_NOT_CLEARED", "Rights evidence does not override robots rules or separate access restrictions.", operation);
  }
  if (operation === "DOWNLOAD" && context.downloadAuthorizationConfirmed !== true) {
    return result("QUARANTINED", "DOWNLOAD_AUTHORIZATION_NOT_CONFIRMED", "A license grant alone does not establish permission to automate a download.", operation);
  }

  if (evidence.licenseId === "MIT" && ["PUBLIC_DISPLAY", "REDISTRIBUTE", "DERIVATIVE"].includes(operation) &&
      context.noticeRetained !== true) {
    return result("QUARANTINED", "MIT_NOTICE_REQUIREMENT_UNMET", "The required copyright and permission notice must be retained.", operation);
  }
  if (evidence.licenseId === "MIT" && ["PUBLIC_DISPLAY", "REDISTRIBUTE", "DERIVATIVE"].includes(operation)) {
    conditions.push("RETAIN_COPYRIGHT_AND_PERMISSION_NOTICE");
  }

  return {
    policyVersion: POLICY_VERSION,
    status: conditions.length ? "RESTRICTED" : "APPROVED",
    operation,
    reasonCodes: [],
    message: conditions.length
      ? "The operation is permitted only while all listed license conditions are preserved."
      : "The exact operation is explicitly permitted by the reviewed, document-scoped evidence.",
    conditions,
    evidence: {
      sourceId: source.id,
      documentId: document.id,
      assetId: document.assetId ?? null,
      licenseId: evidence.licenseId,
      evidenceSha256: evidence.sha256.toLowerCase()
    },
    catalogMutationAllowed: false
  };
}

export const RIGHTS_DECISION_POLICY_VERSION = POLICY_VERSION;
