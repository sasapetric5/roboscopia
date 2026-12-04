import { createHash } from "node:crypto";
import { evaluateRightsDecision } from "./rights-decision-engine.mjs";

const OPERATIONS = [
  "AUTOMATED_ACCESS",
  "DOWNLOAD",
  "PROCESS",
  "PUBLIC_DISPLAY",
  "REDISTRIBUTE",
  "DERIVATIVE",
  "COMMERCIAL_USE",
];
const sha256 = (value) => createHash("sha256").update(value, "utf8").digest("hex");
const permissionKey = {
  AUTOMATED_ACCESS: "automatedAccess",
  DOWNLOAD: "download",
  PROCESS: "process",
  PUBLIC_DISPLAY: "publicDisplay",
  REDISTRIBUTE: "redistribute",
  DERIVATIVE: "derivative",
  COMMERCIAL_USE: "commercialUse",
};

function blocked(code, message, operation) {
  return {
    policyVersion: "1.0.0",
    status: "QUARANTINED",
    operation,
    reasonCodes: [code],
    message,
    conditions: [],
    catalogMutationAllowed: false,
  };
}

/**
 * Bridges a scoped Evidence Package to the strict Rights Decision Engine.
 * This adapter intentionally grants only the operation already reviewed for
 * this pilot: processing technical-data text and relevant contextual text.
 * The broader CC BY-SA license grant is not treated as Roboscopia approval for
 * public display, redistribution, derivatives, automated access or downloads.
 */
export function evaluateEvidencePackageRights({
  evidencePackage,
  canonicalSource,
  operation,
  context = {},
  now = new Date().toISOString(),
} = {}) {
  if (!evidencePackage || typeof evidencePackage !== "object" ||
      !canonicalSource || typeof canonicalSource !== "object") {
    return blocked("PACKAGE_OR_SOURCE_MISSING", "An Evidence Package and canonical Source Registry record are required.", operation ?? null);
  }
  const document = evidencePackage.document ?? {};
  const rights = evidencePackage.rights ?? {};
  const license = rights.licenseEvidence ?? {};
  if (!document.sourceId || document.sourceId !== canonicalSource.id) {
    return blocked("PACKAGE_SOURCE_ID_MISMATCH", "The package must identify the exact canonical source record.", operation ?? null);
  }
  if (rights.status !== "approved_for_scoped_processing" ||
      evidencePackage.review?.rightsReview !== "approved_for_scoped_processing" ||
      !Array.isArray(rights.operationScope) ||
      rights.operationScope.length !== 1 ||
      rights.operationScope[0] !== "PROCESS" ||
      license.assetScope !== "technical_data_text_and_relevant_context") {
    return blocked("PACKAGE_RIGHTS_SCOPE_NOT_APPROVED", "Only the explicitly reviewed technical-data text processing scope is currently approved.", operation ?? null);
  }
  if (!/^[a-f0-9]{64}$/i.test(document.sha256 ?? "") ||
      !/^[a-f0-9]{64}$/i.test(license.documentSha256 ?? "") ||
      license.documentSha256.toLowerCase() !== document.sha256.toLowerCase()) {
    return blocked("PACKAGE_DOCUMENT_HASH_MISMATCH", "The license evidence must bind to the exact acquired document SHA-256.", operation ?? null);
  }
  if (typeof license.notice !== "string" || !license.notice.trim() ||
      !/^[a-f0-9]{64}$/i.test(license.sha256 ?? "") ||
      sha256(license.notice) !== license.sha256.toLowerCase()) {
    return blocked("PACKAGE_LICENSE_EVIDENCE_HASH_MISMATCH", "The exact license notice excerpt must match its recorded SHA-256.", operation ?? null);
  }
  if (license.licenseId !== "CC-BY-SA-4.0" ||
      license.url !== document.sourceUrl ||
      !license.locator?.includes("PDF p.8") ||
      license.evidenceKind !== "official_license_text_excerpt") {
    return blocked("PACKAGE_LICENSE_EVIDENCE_INCOMPLETE", "The exact license notice, source URL, locator and supported license identifier are required.", operation ?? null);
  }

  const permissions = Object.fromEntries(OPERATIONS.map((item) => [permissionKey[item], item === "PROCESS"]));
  const engineDocument = {
    id: evidencePackage.id,
    sourceId: canonicalSource.id,
    assetId: "technical-data-text",
    url: document.sourceUrl,
    sha256: document.sha256,
    rightsEvidence: {
      documentId: evidencePackage.id,
      assetId: "technical-data-text",
      documentUrl: document.sourceUrl,
      url: license.url,
      sha256: license.sha256,
      documentSha256: document.sha256,
      locator: license.locator,
      evidenceKind: license.evidenceKind,
      licenseId: license.licenseId,
      permissions,
    },
  };
  return evaluateRightsDecision({
    source: canonicalSource,
    document: engineDocument,
    operation,
    context,
    now,
  });
}

export function evaluateEvidencePackageRightsMatrix({
  evidencePackage,
  canonicalSource,
  contextByOperation = {},
  now = new Date().toISOString(),
} = {}) {
  const decisions = OPERATIONS.map((operation) => evaluateEvidencePackageRights({
    evidencePackage,
    canonicalSource,
    operation,
    context: contextByOperation[operation] ?? {},
    now,
  }));
  return {
    packageId: evidencePackage?.id ?? null,
    sourceId: evidencePackage?.document?.sourceId ?? null,
    scope: "technical_data_text_and_relevant_context",
    decisions,
    counts: {
      approved: decisions.filter((item) => item.status === "APPROVED").length,
      restricted: decisions.filter((item) => item.status === "RESTRICTED").length,
      quarantined: decisions.filter((item) => item.status === "QUARANTINED").length,
    },
    catalogMutationAllowed: false,
    automaticPublicationAllowed: false,
  };
}
