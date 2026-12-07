import { createHash } from "node:crypto";
import { verifyMediaRightsCandidate } from "./media-rights-verification-engine.mjs";
const HUMAN_EXCEPTION_CODES = new Set(["PROVIDER_ASSET_ID_MISMATCH","ORIGINAL_ASSET_PAGE_MISMATCH","TITLE_METADATA_CHANGED","CREATOR_METADATA_CHANGED","LICENSE_METADATA_NOT_CANONICAL","LICENSE_CHANGED_SINCE_DISCOVERY","LICENSE_VERSION_CHANGED","THIRD_PARTY_OR_RESTRICTION_FLAG_PRESENT","ATTRIBUTION_METADATA_MISSING"]);
function summarize(items) {
  return {
    total: items.length,
    metadataVerified: items.filter(item => item.rightsVerification?.status === "METADATA_VERIFIED").length,
    quarantined: items.filter(item => item.rightsVerification?.status === "QUARANTINED").length,
    deferred: items.filter(item => item.status === "deferred_rights_policy").length,
    humanExceptionReview: items.filter(item => item.reviewLane === "human_exception_review").length,
    publicationEligible: 0, catalogMutationAllowed: false
  };
}
/** Sequential metadata verification only; returns a new report and never mutates queue/catalog or fetches media binaries. */
export async function runMediaRightsVerificationBatch({ queue, verify = verifyMediaRightsCandidate, fetchImpl = globalThis.fetch, now = new Date().toISOString(), maxItems = 100, recordAudit = null } = {}) {
  if (!queue || !Array.isArray(queue.items)) throw new TypeError("queue.items must be an array");
  if (typeof verify !== "function") throw new TypeError("verify must be a function");
  if (recordAudit !== null && typeof recordAudit !== "function") throw new TypeError("recordAudit must be a function when provided");
  if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > 500) throw new RangeError("maxItems must be an integer between 1 and 500");
  if (!Number.isFinite(Date.parse(now))) throw new TypeError("now must be a valid timestamp");
  const seen = new Set();
  for (const item of queue.items) {
    if (!item || typeof item.id !== "string" || !item.id.trim()) throw new TypeError("every queue item requires an id");
    if (seen.has(item.id)) throw new Error("duplicate queue item id: " + item.id);
    seen.add(item.id);
  }
  let processed = 0;
  const items = [];
  const persistedAudit = [];
  for (const original of queue.items) {
    if (original.reviewLane !== "automated_verification" || processed >= maxItems) { items.push({ ...original }); continue; }
    processed++;
    let result;
    try { result = await verify({ candidate: original, fetchImpl, now }); }
    catch {
      result = { schemaVersion:"1.0.0", status:"QUARANTINED", candidateId:original.id, reasonCodes:["VERIFIER_UNEXPECTED_FAILURE"], rightsStatus:"review_required", publicationEligible:false, catalogMutationAllowed:false };
    }
    const codes = Array.isArray(result?.reasonCodes) ? result.reasonCodes : [];
    const exception = result?.status === "QUARANTINED" && codes.some(code => HUMAN_EXCEPTION_CODES.has(code));
    const metadataVerified = result?.status === "METADATA_VERIFIED";
    const permanentUnavailable = result?.status === "QUARANTINED" && codes.some(code => /_HTTP_(404|410)$/.test(code));
    const transientFailure = result?.status === "QUARANTINED" && !permanentUnavailable && codes.some(code =>
      code.includes("_REQUEST_FAILED") || code.includes("_INVALID_JSON") || /_HTTP_(408|425|429|5\\d\\d)$/.test(code)
    );
    const reviewLane = exception ? "human_exception_review" : metadataVerified ? "automated_scope_checks_pending" : "excluded_or_deferred";
    const status = metadataVerified ? "metadata_verified_scope_checks_pending" : exception ? "human_exception_review_required" : "deferred_rights_policy";
    const outputItem = {
      ...original, status, reviewLane, rightsVerification: result,
      rightsEvidence: metadataVerified ? result.metadataEvidence : null,
      attributionRecord: metadataVerified ? result.attribution : null,
      publicationEligible: false, checks: { ...(original.checks ?? {}) },
      ...(transientFailure ? { deferralReason: "provider_temporarily_unavailable" } :
        permanentUnavailable ? { deferralReason: "provider_asset_unavailable" } : {})
    };
    items.push(outputItem);
    if (recordAudit) {
      const stableId = createHash("sha256").update(original.id).digest("hex");
      const event = metadataVerified ? "media_rights_verified" : exception ? "media_rights_exception" : "media_rights_deferred";
      const persisted = await recordAudit({
        schemaVersion: "1.0.0",
        candidateId: "media-" + stableId.slice(0, 32),
        decisionId: "media-rights-" + stableId.slice(0, 32),
        decision: status,
        event,
        generatedAt: now,
        mediaCandidateId: original.id,
        provider: original.provider ?? null,
        reviewLane,
        reasonCodes: codes,
        metadataEvidenceSha256: result?.metadataEvidence?.metadataSha256 ?? null,
        metadataEvidence: metadataVerified ? result.metadataEvidence : null,
        attributionRecord: metadataVerified ? result.attribution : null
      });
      persistedAudit.push({ candidateId: original.id, ...persisted });
    }
  }
  return {
    schemaVersion:"1.0.0", verificationVersion:"1.0.0",
    queueId:queue.id ?? null, modelId:queue.modelId ?? null, createdAt:now,
    processed, remainingAutomated:items.filter(item => item.reviewLane === "automated_verification").length,
    summary:summarize(items), items,
    audit:{
      generatedAt:now,
      records:items.map(item=>({candidateId:item.id,status:item.rightsVerification?.status ?? "NOT_PROCESSED",reviewLane:item.reviewLane,reasonCodes:item.rightsVerification?.reasonCodes ?? [],metadataEvidenceSha256:item.rightsVerification?.metadataEvidence?.metadataSha256 ?? null})),
      publicationEligible:false,catalogMutationAllowed:false
    },
    auditPersistence: { configured: Boolean(recordAudit), persisted: persistedAudit.length, records: persistedAudit },
    publicationEligible:false,catalogMutationAllowed:false
  };
}
