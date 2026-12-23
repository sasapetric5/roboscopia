import { createHash } from "node:crypto";
import { evaluateEvidencePackageRights } from "../../scripts/evidence-package-rights-adapter.mjs";

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SHA256 = /^[a-f0-9]{64}$/i;

export function createParol6LiveProcessAuthorizer({ resolveAuthoritativeContext, now = () => new Date().toISOString() } = {}) {
  if (typeof resolveAuthoritativeContext !== "function" || typeof now !== "function") {
    throw new TypeError("PAROL6_LIVE_PROCESS_AUTHORIZER_CONFIG_REQUIRED");
  }
  return async function assertProcess(expected = {}) {
    if (!ID.test(expected.jobId || "") || !ID.test(expected.sourceId || "") ||
        !ID.test(expected.documentId || "") || !ID.test(expected.ownerUserId || "") ||
        !ID.test(expected.threadId || "") || !SHA256.test(expected.sha256 || "")) {
      throw new Error("PAROL6_LIVE_PROCESS_IDENTITY_INVALID");
    }
    // Resolve afresh on every call: this callback must read the canonical job,
    // source registry and evidence package, not return process-cached snapshots.
    const current = await resolveAuthoritativeContext({
      jobId: expected.jobId, sourceId: expected.sourceId, documentId: expected.documentId,
    });
    const job = current?.job;
    const pkg = current?.evidencePackage;
    const source = current?.canonicalSource;
    if (!job || job.jobId !== expected.jobId || job.userId !== expected.ownerUserId ||
        job.workflowId !== "parol6-document-v1" || job.status !== "running" ||
        job.sourceId !== expected.sourceId || job.documentId !== expected.documentId ||
        typeof job.sha256 !== "string" || job.sha256.toLowerCase() !== expected.sha256.toLowerCase() ||
        !pkg?.document || pkg.id !== expected.documentId ||
        pkg.document.sourceId !== expected.sourceId ||
        typeof pkg.document.sha256 !== "string" ||
        pkg.document.sha256.toLowerCase() !== expected.sha256.toLowerCase() ||
        source?.id !== expected.sourceId) {
      return { ok: false, status: "QUARANTINED", operation: "PROCESS",
        reasonCodes: ["PAROL6_LIVE_REGISTRY_IDENTITY_MISMATCH"] };
    }
    const evaluatedAtIso = now();
    const evaluatedAtMs = Date.parse(evaluatedAtIso);
    if (!Number.isFinite(evaluatedAtMs)) throw new Error("PAROL6_LIVE_PROCESS_CLOCK_INVALID");
    const decision = evaluateEvidencePackageRights({
      evidencePackage: pkg, canonicalSource: source, operation: "PROCESS", now: evaluatedAtIso,
    });
    if (decision.status !== "APPROVED") {
      return { ok: false, status: decision.status, operation: "PROCESS",
        sourceId: expected.sourceId,
        evidence: { sourceId: expected.sourceId, documentId: expected.documentId, sha256: expected.sha256.toLowerCase() },
        reasonCodes: decision.reasonCodes };
    }
    const material = JSON.stringify({
      operation: "PROCESS", sourceId: expected.sourceId, documentId: expected.documentId,
      sha256: expected.sha256.toLowerCase(), policyVersion: decision.policyVersion,
      evaluatedAt: evaluatedAtIso, rightsEvidence: pkg.rights?.licenseEvidence, sourceRights: source.rights,
    });
    const decisionId = "rights-decision-" + createHash("sha256").update(material, "utf8").digest("hex");
    return {
      ok: true, status: "APPROVED", operation: "PROCESS", sourceId: expected.sourceId,
      evidence: { sourceId: expected.sourceId, documentId: expected.documentId, sha256: expected.sha256.toLowerCase() },
      decisionId, evaluatedAt: Math.floor(evaluatedAtMs / 1000), policyVersion: decision.policyVersion,
      reasonCodes: decision.reasonCodes,
    };
  };
}
