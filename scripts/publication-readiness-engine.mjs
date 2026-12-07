import { createHash } from "node:crypto";

export const REQUIRED_PUBLICATION_GATES = Object.freeze([
  "content",
  "facts",
  "provenance",
  "media_rights",
  "seo",
  "internal_links",
  "external_sources",
  "security",
  "duplicates",
  "freshness"
]);

// These gates protect the identity, factual integrity, lawful use and safety of
// the material that is actually displayed. Optional quality work must not block
// an otherwise sound partial profile.
export const HARD_PUBLICATION_GATES = Object.freeze([
  "content",
  "facts",
  "provenance",
  "media_rights",
  "security",
  "duplicates"
]);

export const ADVISORY_PUBLICATION_GATES = Object.freeze(
  REQUIRED_PUBLICATION_GATES.filter(name => !HARD_PUBLICATION_GATES.includes(name))
);

const GATE_STATUSES = new Set(["passed", "not_applicable", "needs_verification", "failed", "quarantine"]);

function normalizeGate(name, gate) {
  if (!gate || typeof gate !== "object" || Array.isArray(gate)) {
    return {
      name,
      blocking: HARD_PUBLICATION_GATES.includes(name),
      status: "needs_verification",
      reasonCodes: ["GATE_REPORT_MISSING"],
      details: "A gate report was not supplied."
    };
  }
  if (!GATE_STATUSES.has(gate.status)) {
    return {
      name,
      blocking: true,
      status: "quarantine",
      reasonCodes: ["GATE_STATUS_INVALID"],
      details: "Gate status is missing or not recognized; fail closed."
    };
  }
  const reasonCodes = Array.isArray(gate.reasonCodes)
    ? [...new Set(gate.reasonCodes.filter(code => typeof code === "string" && /^[A-Z0-9_]{2,80}$/.test(code)))].sort()
    : [];
  if (gate.status === "not_applicable" && (name !== "media_rights" || !reasonCodes.includes("NO_MEDIA_ATTACHED"))) {
    return {
      name,
      blocking: true,
      status: "quarantine",
      reasonCodes: ["NOT_APPLICABLE_SCOPE_INVALID"],
      details: "Only media_rights may be not_applicable, and only when no media is attached."
    };
  }
  if (gate.status !== "passed" && reasonCodes.length === 0) reasonCodes.push("GATE_REQUIRES_ATTENTION");
  return {
    name,
    blocking: HARD_PUBLICATION_GATES.includes(name),
    status: gate.status,
    reasonCodes,
    details: typeof gate.details === "string" ? gate.details.slice(0, 500) : ""
  };
}

/**
 * Page-level deterministic publication decision.
 * Hard gates protect displayed content; advisory gates create a visible
 * improvement backlog without withholding a safe, evidence-backed partial page.
 * A not_applicable result must explain why the gate does not apply (for example,
 * no media asset is attached to the page). This function never publishes or mutates data.
 */
export function evaluatePublicationReadiness({ pageId, gates, now = new Date().toISOString(), policyVersion = "1.1.0" }) {
  if (typeof pageId !== "string" || !/^[a-z0-9][a-z0-9._-]{0,119}$/i.test(pageId)) {
    throw new TypeError("pageId must be a stable non-empty identifier");
  }
  if (!gates || typeof gates !== "object" || Array.isArray(gates)) {
    throw new TypeError("gates must be an object keyed by required gate name");
  }
  if (!Number.isFinite(Date.parse(now))) throw new TypeError("now must be a valid timestamp");
  if (typeof policyVersion !== "string" || !policyVersion.trim()) throw new TypeError("policyVersion must be a non-empty string");

  const normalized = REQUIRED_PUBLICATION_GATES.map(name => normalizeGate(name, gates[name]));
  const hardGates = normalized.filter(gate => gate.blocking);
  const hardFailures = hardGates.filter(gate => gate.status === "failed" || gate.status === "quarantine");
  const hardPending = hardGates.filter(gate => gate.status === "needs_verification");
  const advisory = normalized.filter(gate => !gate.blocking);
  const advisoryFindings = advisory.filter(gate => gate.status !== "passed" && gate.status !== "not_applicable");
  const decision = hardFailures.length ? "quarantine" : hardPending.length ? "needs_verification" : "publish";
  const reasonCodes = [...new Set(normalized.flatMap(gate => gate.reasonCodes.map(code => gate.name.toUpperCase() + "_" + code)))].sort();
  const material = JSON.stringify({ pageId, policyVersion, decision, gates: normalized, reasonCodes });
  return {
    decisionId: createHash("sha256").update(material).digest("hex").slice(0, 32),
    pageId,
    generatedAt: now,
    policyVersion,
    decision,
    publishEligible: decision === "publish",
    gates: normalized,
    counts: {
      required: normalized.length,
      hardRequired: hardGates.length,
      passed: normalized.filter(gate => gate.status === "passed").length,
      notApplicable: normalized.filter(gate => gate.status === "not_applicable").length,
      needsVerification: normalized.filter(gate => gate.status === "needs_verification").length,
      hardNeedsVerification: hardPending.length,
      advisoryFindings: advisoryFindings.length,
      failed: normalized.filter(gate => gate.status === "failed").length,
      hardFailures: hardFailures.length,
      quarantined: normalized.filter(gate => gate.status === "quarantine").length
    },
    publicationWarnings: advisoryFindings.map(gate => ({
      gate: gate.name,
      status: gate.status,
      reasonCodes: gate.reasonCodes,
      details: gate.details
    })),
    reasonCodes,
    catalogMutationAllowed: false,
    publicationActionPerformed: false
  };
}
