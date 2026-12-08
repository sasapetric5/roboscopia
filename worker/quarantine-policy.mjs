export const OWNER_QUARANTINE_ACTIONS = Object.freeze([
  "request_automated_recheck", "keep_quarantined", "reject_candidate",
]);

export function ownerQuarantineControls(item) {
  const passed = name => item?.gates?.find(gate => gate?.name === name)?.status === "passed";
  const available = item?.event === "candidate_quarantined" &&
    item.releaseEligible === true &&
    item.quarantineClass === "reviewable" &&
    passed("publication_rights") &&
    passed("media_rights");
  return {
    available,
    actions: available ? [...OWNER_QUARANTINE_ACTIONS] : [],
    publicationApproval: false,
    legalGateBypass: false,
  };
}

export function buildOwnerQuarantineList(events) {
  const resolved = new Set(events
    .filter(event => event.event === "owner_quarantine_decision")
    .map(event => event.decisionId));
  return events
    .filter(event => event.event === "candidate_quarantined")
    .filter(event => !resolved.has(event.decisionId))
    .map(event => ({ ...event, ownerReview: ownerQuarantineControls(event) }))
    .filter(event => event.ownerReview.available);
}

export function validateOwnerDecision(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "INVALID_REQUEST";
  const allowed = ["candidateId", "decisionId", "action", "note"];
  if (Object.keys(input).some(key => !allowed.includes(key))) return "UNKNOWN_FIELD";
  if (typeof input.candidateId !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(input.candidateId) ||
      typeof input.decisionId !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(input.decisionId)) return "INVALID_ID";
  if (!OWNER_QUARANTINE_ACTIONS.includes(input.action)) return "ACTION_NOT_ALLOWED";
  if (typeof input.note !== "string" || !input.note.trim() || input.note.trim().length > 1000) return "NOTE_REQUIRED";
  return null;
}
