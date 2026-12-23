import { createHash } from "node:crypto";
import { evaluateEvidencePackageRights } from "../scripts/evidence-package-rights-adapter.mjs";

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/**
 * Narrow PROCESS-only gate for the user-supplied PAROL6 Library copy.
 * It intentionally does not authorize network access, DOWNLOAD, public display,
 * redistribution, candidate approval, or catalog mutation.
 */
export function createParol6ProcessGate({ evidencePackage, database, now = () => new Date().toISOString() } = {}) {
  if (!evidencePackage?.document || !database || !Array.isArray(database.sources) ||
      typeof now !== "function") throw new TypeError("PAROL6_PROCESS_GATE_DEPENDENCIES_REQUIRED");

  return Object.freeze({
    async assertProcessAllowed({ sourceId, principal } = {}) {
      if (!ID.test(sourceId || "") || !principal || principal.authenticated !== true ||
          !ID.test(principal.userId || "") || !ID.test(principal.threadId || "")) {
        return { ok: false, code: "AUTHENTICATED_PROCESS_PRINCIPAL_REQUIRED" };
      }
      if (sourceId !== evidencePackage.document.sourceId ||
          evidencePackage.document.sourceCaptureMethod !== "user_supplied_library_copy") {
        return { ok: false, code: "PAROL6_USER_SUPPLIED_SOURCE_REQUIRED" };
      }
      const matches = database.sources.filter(source => source?.id === sourceId);
      if (matches.length !== 1) return { ok: false, code: "CANONICAL_PAROL6_SOURCE_NOT_UNIQUE" };
      const canonicalSource = matches[0];
      if (canonicalSource.reviewStatus !== "verified" ||
          canonicalSource.authorityTier !== "manufacturer_primary" ||
          canonicalSource.rights?.processingPermitted !== true) {
        return { ok: false, code: "CANONICAL_SOURCE_PROCESS_GRANT_MISSING" };
      }
      const timestamp = now();
      if (typeof timestamp !== "string" || !Number.isFinite(Date.parse(timestamp))) {
        return { ok: false, code: "PAROL6_PROCESS_GATE_CLOCK_INVALID" };
      }
      const decision = evaluateEvidencePackageRights({
        evidencePackage, canonicalSource, operation: "PROCESS", now: timestamp,
      });
      if (decision.status !== "APPROVED") {
        return { ok: false, code: "PAROL6_PROCESS_RIGHTS_NOT_APPROVED",
          reasonCodes: decision.reasonCodes.slice(0, 10) };
      }
      const decisionId = "parol6-" + createHash("sha256").update([
        evidencePackage.id,
        sourceId,
        evidencePackage.document.sha256.toLowerCase(),
        evidencePackage.rights.licenseEvidence.sha256.toLowerCase(),
        canonicalSource.rights.reviewedAt,
        canonicalSource.rights.reviewedBy,
        canonicalSource.rights.basis,
        decision.policyVersion,
      ].join("\\0"), "utf8").digest("hex");
      return {
        ok: true, sourceId, documentId: evidencePackage.id,
        sha256: evidencePackage.document.sha256.toLowerCase(),
        operation: "PROCESS", decisionId,
        evaluatedAt: Math.floor(Date.parse(timestamp) / 1000),
        downloadAuthorized: false, automatedAccessAuthorized: false,
        publicDisplayAuthorized: false, redistributionAuthorized: false,
      };
    },
  });
}
