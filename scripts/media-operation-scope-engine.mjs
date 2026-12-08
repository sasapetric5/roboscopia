import { evaluateRightsDecision } from "./rights-decision-engine.mjs";

const POLICY_VERSION = "1.0.0";
const HASH = /^[a-f0-9]{64}$/i;
const OPERATIONS = {
  commercial_display: ["PUBLIC_DISPLAY", "COMMERCIAL_USE"],
  host_storage: ["DOWNLOAD"],
  thumbnail: ["DOWNLOAD", "PROCESS", "DERIVATIVE", "PUBLIC_DISPLAY"],
  crop_resize: ["DOWNLOAD", "PROCESS", "DERIVATIVE"],
  annotation: ["DOWNLOAD", "PROCESS", "DERIVATIVE"],
  deep_zoom: ["DOWNLOAD", "PROCESS", "DERIVATIVE", "PUBLIC_DISPLAY"],
  video_embed: ["PUBLIC_DISPLAY"]
};

const fail = (code, message, operation) => ({
  policyVersion: POLICY_VERSION, status: "QUARANTINED", operation,
  reasonCodes: [code], message, dependencyDecisions: [],
  publicationEligible: false, catalogMutationAllowed: false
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

function validateScopedEvidence({ document, operation, now }) {
  const rights = document.rightsEvidence ?? {};
  const scope = rights.mediaOperationScope?.[operation];
  if (!scope || scope.permitted !== true || scope.assetId !== document.assetId || !validEvidence(scope)) {
    return ["MEDIA_OPERATION_SCOPE_EVIDENCE_INCOMPLETE"];
  }
  if (Date.parse(scope.reviewedAt) > Date.parse(now)) return ["MEDIA_OPERATION_SCOPE_REVIEW_FROM_FUTURE"];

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
  return [];
}

/**
 * Checks one exact media operation. Metadata/licence labels alone are never
 * enough: each operation needs asset-scoped permission, rights-holder authority,
 * third-party clearance, a matching security scan and all underlying licence
 * permissions. This is an evaluator only; it never publishes or mutates data.
 */
export function evaluateMediaOperationScope({
  source, document, operation, context = {}, now = new Date().toISOString()
} = {}) {
  const dependencies = OPERATIONS[operation];
  if (!dependencies) return fail("UNSUPPORTED_MEDIA_OPERATION", "The requested media operation is not recognized.", operation ?? null);
  if (!document || typeof document !== "object" || !source || typeof source !== "object") {
    return fail("MISSING_SOURCE_OR_DOCUMENT", "An exact source and media asset document are required.", operation);
  }
  if (!document.assetId || !HASH.test(document.sha256 ?? "")) {
    return fail("MEDIA_ASSET_IDENTITY_INCOMPLETE", "The media asset requires an exact asset ID and SHA-256.", operation);
  }
  if (!validDate(now)) return fail("INVALID_DECISION_TIMESTAMP", "A valid decision timestamp is required.", operation);

  const evidenceErrors = validateScopedEvidence({ document, operation, now });
  if (evidenceErrors.length) {
    const messages = {
      MEDIA_OPERATION_SCOPE_EVIDENCE_INCOMPLETE: "This exact operation has no valid, asset-scoped permission evidence.",
      MEDIA_OPERATION_SCOPE_REVIEW_FROM_FUTURE: "The operation-scope review timestamp is in the future.",
      RIGHTSHOLDER_AUTHORITY_NOT_VERIFIED: "Rights-holder authority has not been verified with traceable evidence.",
      RIGHTSHOLDER_AUTHORITY_REVIEW_FROM_FUTURE: "The rights-holder authority review timestamp is in the future.",
      THIRD_PARTY_RIGHTS_NOT_CLEARED: "Depicted people, trademarks, logos and other third-party rights have not been cleared.",
      THIRD_PARTY_RIGHTS_REVIEW_FROM_FUTURE: "The third-party rights review timestamp is in the future.",
      MEDIA_SECURITY_REVIEW_NOT_PASSED: "The exact asset has not passed a matching malware and file-type security review."
    };
    return fail(evidenceErrors[0], messages[evidenceErrors[0]], operation);
  }

  if (operation === "video_embed" &&
      !(document.mediaType === "video" || /^video\//i.test(document.mimeType ?? ""))) {
    return fail("VIDEO_ASSET_TYPE_REQUIRED", "Video embedding is permitted only for an asset explicitly identified as video.", operation);
  }
  if (operation === "video_embed" &&
      (context.embedProviderAuthorization !== true || context.platformTermsReviewed !== true)) {
    return fail("VIDEO_EMBED_PROVIDER_TERMS_NOT_CLEARED", "Embedding requires provider authorization and reviewed platform terms; a public URL alone is insufficient.", operation);
  }
  if (operation === "commercial_display" && context.commercialUse !== true) {
    return fail("COMMERCIAL_CONTEXT_NOT_CONFIRMED", "The intended commercial display context must be explicitly confirmed.", operation);
  }

  const dependencyDecisions = dependencies.map(baseOperation => evaluateRightsDecision({
    source, document, operation: baseOperation,
    context: {
      ...context,
      ...(baseOperation === "COMMERCIAL_USE" ? { commercialUse: true } : {}),
      ...(baseOperation === "PUBLIC_DISPLAY" || baseOperation === "DERIVATIVE"
        ? { attributionProvided: context.attributionProvided === true } : {})
    },
    now
  }));
  const blocked = dependencyDecisions.find(item => !["APPROVED", "RESTRICTED"].includes(item.status));
  if (blocked) {
    return {
      policyVersion: POLICY_VERSION, status: "QUARANTINED", operation,
      reasonCodes: blocked.reasonCodes, message: "At least one underlying licence or source permission blocks this media operation.",
      dependencyDecisions, publicationEligible: false, catalogMutationAllowed: false
    };
  }

  const conditions = [...new Set(dependencyDecisions.flatMap(item => item.conditions ?? []))];
  return {
    policyVersion: POLICY_VERSION,
    status: conditions.length ? "RESTRICTED" : "APPROVED",
    operation,
    reasonCodes: [],
    message: conditions.length
      ? "The operation is allowed only while every listed licence condition remains satisfied."
      : "The exact media operation passed operation-scope, authority, third-party, security and underlying licence checks.",
    conditions,
    dependencyDecisions,
    asset: { assetId: document.assetId, documentId: document.id, sha256: document.sha256.toLowerCase() },
    publicationEligible: false,
    catalogMutationAllowed: false
  };
}

export function evaluateMediaOperationMatrix({ source, document, contextByOperation = {}, now } = {}) {
  const decisions = Object.keys(OPERATIONS).map(operation => evaluateMediaOperationScope({
    source, document, operation, context: contextByOperation[operation] ?? {}, now
  }));
  return {
    schemaVersion: POLICY_VERSION,
    assetId: document?.assetId ?? null,
    decisions,
    counts: {
      approved: decisions.filter(item => item.status === "APPROVED").length,
      restricted: decisions.filter(item => item.status === "RESTRICTED").length,
      quarantined: decisions.filter(item => item.status === "QUARANTINED").length
    },
    publicationEligible: false,
    catalogMutationAllowed: false
  };
}
