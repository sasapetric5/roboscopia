import { createHash } from "node:crypto";
import { evaluateEvidencePackageRights } from "../../scripts/evidence-package-rights-adapter.mjs";

const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Resolves PROCESS permission from the exact committed Evidence Package and
 * canonical Source Registry record. No request/agent/queue field can grant it.
 */
export function createParol6ProcessSourceGate({
  evidencePackage, sourceRecords, now = () => new Date().toISOString(),
} = {}) {
  if (!plain(evidencePackage) || !Array.isArray(sourceRecords) || typeof now !== "function") {
    throw new TypeError("PAROL6_CANONICAL_PROCESS_GATE_DEPENDENCIES_REQUIRED");
  }
  const sourceId = evidencePackage.document?.sourceId;
  const matches = sourceRecords.filter(record => record?.id === sourceId);
  if (!sourceId || matches.length !== 1) {
    throw new Error("PAROL6_CANONICAL_SOURCE_MUST_MATCH_EXACTLY_ONCE");
  }
  const canonicalSource = matches[0];
  return Object.freeze({
    async assertProcessAllowed({ sourceId: requestedSourceId, principal } = {}) {
      if (requestedSourceId !== sourceId || !principal || principal.authenticated !== true ||
          typeof principal.userId !== "string" || typeof principal.threadId !== "string") {
        return { ok: false, code: "PAROL6_PROCESS_IDENTITY_OR_SOURCE_MISMATCH" };
      }
      let timestamp;
      try { timestamp = now(); } catch {
        return { ok: false, code: "PAROL6_PROCESS_CLOCK_UNAVAILABLE" };
      }
      if (typeof timestamp !== "string" || !Number.isFinite(Date.parse(timestamp))) {
        return { ok: false, code: "PAROL6_PROCESS_CLOCK_INVALID" };
      }
      let decision;
      try {
        decision = evaluateEvidencePackageRights({
          evidencePackage, canonicalSource, operation: "PROCESS", now: timestamp,
        });
      } catch {
        return { ok: false, code: "PAROL6_PROCESS_RIGHTS_EVALUATION_FAILED" };
      }
      if (decision?.status !== "APPROVED" || decision.operation !== "PROCESS") {
        return {
          ok: false,
          code: "PAROL6_PROCESS_NOT_APPROVED",
          reasonCodes: Array.isArray(decision?.reasonCodes) ? decision.reasonCodes : [],
        };
      }
      const grantId = "parol6-" + createHash("sha256").update([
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
        ok: true, sourceId, operation: "PROCESS", policyVersion: decision.policyVersion,
        decisionId: grantId, evaluatedAt: Math.floor(Date.parse(timestamp) / 1000),
      };
    },
  });
}
