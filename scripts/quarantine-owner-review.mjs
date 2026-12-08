import { REQUIRED_PUBLICATION_GATES } from "./publication-readiness-engine.mjs";

const ACTIONS = Object.freeze([
  "request_automated_recheck",
  "keep_quarantined",
  "reject_candidate",
]);

export function buildOwnerQuarantineReviewControls(item) {
  const available = item?.event === "candidate_quarantined" &&
    item.releaseEligible === true &&
    item.quarantineClass === "reviewable" &&
    item.gates?.find(gate => gate.name === "publication_rights")?.status === "passed" &&
    item.gates?.find(gate => gate.name === "media_rights")?.status === "passed";
  return available
    ? { available: true, actions: [...ACTIONS], publicationApproval: false }
    : { available: false, actions: [], publicationApproval: false };
}

/**
 * Records the owner's exception decision. The host must provide a real owner
 * authenticator and an automated-recheck queue; this function never publishes.
 */
export async function applyOwnerQuarantineDecision({
  quarantineItem, action, owner, note, now = new Date().toISOString(),
  authorizeOwner, recordAudit, enqueueAutomatedRecheck,
} = {}) {
  const controls = buildOwnerQuarantineReviewControls(quarantineItem);
  if (!controls.available) throw new Error("OWNER_REVIEW_NOT_AVAILABLE: publication or media rights are not cleared");
  if (!ACTIONS.includes(action)) throw new TypeError("owner quarantine action is not allowed");
  if (typeof owner !== "string" || !owner.trim() || owner.length > 120) throw new TypeError("owner identity is required");
  if (typeof note !== "string" || !note.trim() || note.length > 1000) throw new TypeError("owner decision note is required");
  if (!Number.isFinite(Date.parse(now))) throw new TypeError("now must be a valid timestamp");
  if (typeof authorizeOwner !== "function" ||
      await authorizeOwner({ owner, candidateId: quarantineItem.candidateId, action }) !== true) {
    throw new Error("OWNER_AUTHORIZATION_REQUIRED");
  }
  if (typeof recordAudit !== "function") throw new TypeError("recordAudit callback is required");
  if (action === "request_automated_recheck" && typeof enqueueAutomatedRecheck !== "function") {
    throw new Error("AUTOMATED_RECHECK_QUEUE_NOT_CONFIGURED");
  }
  const event = {
    schemaVersion: "1.0.0",
    event: "owner_quarantine_decision",
    candidateId: quarantineItem.candidateId,
    decisionId: quarantineItem.decisionId,
    action,
    owner: owner.trim(),
    note: note.trim(),
    generatedAt: now,
    legalGate: "publication_rights",
    legalGateStatus: "passed",
    mediaRightsGate: "media_rights",
    mediaRightsGateStatus: "passed",
    gatesToBypass: [],
    publicationApproval: false,
    catalogMutation: false,
  };
  const audit = await recordAudit(event);
  let recheck = null;
  if (action === "request_automated_recheck") {
    recheck = await enqueueAutomatedRecheck({
      candidateId: quarantineItem.candidateId,
      decisionId: quarantineItem.decisionId,
      requestedBy: owner.trim(),
      reason: note.trim(),
      requestedAt: now,
      gatesToReevaluate: REQUIRED_PUBLICATION_GATES.filter(name => !["publication_rights", "media_rights"].includes(name)),
      publicationApproval: false,
    });
  }
  return {
    accepted: true,
    action,
    audit,
    recheckQueued: action === "request_automated_recheck" && recheck?.queued === true,
    publicationApproval: false,
    catalogMutation: false,
  };
}
