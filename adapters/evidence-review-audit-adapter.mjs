import { createHash } from "node:crypto";

const SAFE_ID = /^[a-z0-9][a-z0-9._-]{0,119}$/i;
const OUTCOMES = new Set(["supported", "partially_supported", "contradicted", "not_applicable"]);

function requiredText(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(name + " is required");
  }
  return value.trim();
}

function validTimestamp(value) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new TypeError("generatedAt must be a valid ISO timestamp");
  }
  return value;
}

function auditIdentity(item) {
  const matchId = requiredText(item?.matchId ?? item?.id, "matchId");
  const claimId = requiredText(item?.claimId, "claimId");
  const candidateId = typeof item?.candidateId === "string" && SAFE_ID.test(item.candidateId)
    ? item.candidateId
    : "claim-" + createHash("sha256").update(claimId).digest("hex").slice(0, 24);
  const decisionId = "review-" + createHash("sha256").update(matchId).digest("hex").slice(0, 24);
  return { matchId, claimId, candidateId, decisionId };
}

/**
 * Bridges explicit review-queue lifecycle transitions to the append-only
 * publication audit store. Call once when an item is enqueued or resolved.
 * The adapter never decides whether evidence is correct.
 */
export function createEvidenceReviewAuditAdapter({ recordAudit } = {}) {
  if (typeof recordAudit !== "function") {
    throw new TypeError("recordAudit callback is required");
  }

  return {
    async recordEnqueued(item, { generatedAt } = {}) {
      const identity = auditIdentity(item);
      const timestamp = validTimestamp(generatedAt);
      if (item.status !== "open" || item.reviewRequired !== true ||
          item.catalogMutationAllowed !== false) {
        throw new Error("only an open, review-required, catalog-safe item can be enqueued");
      }
      return recordAudit({
        schemaVersion: "1.0.0",
        ...identity,
        event: "review_enqueued",
        decision: "REVIEW_REQUIRED",
        generatedAt: timestamp,
        review: {
          field: item.field ?? null,
          matchStatus: item.matchStatus ?? null,
          reason: item.reason ?? null,
          priority: item.priority ?? "high",
          document: item.document ?? null,
        },
        policy: { humanReviewRequired: true, automaticApproval: false, catalogMutationAllowed: false },
      });
    },


    async recordAutomaticallyTriaged(item, { generatedAt, ruleId, disposition, reasonCodes } = {}) {
      const identity = auditIdentity(item);
      const timestamp = validTimestamp(generatedAt);
      if (item.reviewRequired !== true || item.catalogMutationAllowed !== false) {
        throw new Error("automatic triage requires a review-required, catalog-safe item");
      }
      if (typeof ruleId !== "string" || !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(ruleId)) {
        throw new TypeError("ruleId must be a stable policy identifier");
      }
      const allowedDispositions = new Set(["deferred", "rejected", "escalated"]);
      if (!allowedDispositions.has(disposition)) {
        throw new TypeError("disposition must be deferred, rejected or escalated");
      }
      if (!Array.isArray(reasonCodes) || reasonCodes.length === 0 ||
          reasonCodes.some(code => typeof code !== "string" || !/^[A-Z0-9][A-Z0-9_]{0,79}$/.test(code))) {
        throw new TypeError("automatic triage requires one or more stable reason codes");
      }
      return recordAudit({
        schemaVersion: "1.0.0",
        ...identity,
        event: "review_auto_triaged",
        decision: disposition === "deferred" ? "AUTO_DEFERRED"
          : disposition === "rejected" ? "AUTO_REJECTED" : "EXCEPTION_ESCALATED",
        generatedAt: timestamp,
        triage: {
          disposition,
          ruleId,
          reasonCodes: [...new Set(reasonCodes)],
          matchStatus: item.matchStatus ?? null,
          field: item.field ?? null,
        },
        policy: {
          machineTriage: true,
          humanReviewRequired: disposition === "escalated",
          automaticApproval: false,
          publicationEligible: false,
          catalogMutationAllowed: false,
        },
      });
    },
    async recordResolved(item, { generatedAt } = {}) {
      const identity = auditIdentity(item);
      const timestamp = validTimestamp(generatedAt);
      const review = item.humanReview;
      if (item.status !== "resolved" || !review ||
          !OUTCOMES.has(review.outcome) ||
          typeof review.evidenceLocator !== "string" || !review.evidenceLocator.trim() ||
          typeof review.note !== "string" || !review.note.trim() ||
          typeof review.reviewer !== "string" || !review.reviewer.trim() ||
          !Number.isFinite(Date.parse(review.reviewedAt)) ||
          item.catalogMutationAllowed !== false) {
        throw new Error("a valid explicit human resolution is required");
      }
      return recordAudit({
        schemaVersion: "1.0.0",
        ...identity,
        event: "review_resolved",
        decision: "REVIEW_" + review.outcome.toUpperCase(),
        generatedAt: timestamp,
        review: {
          outcome: review.outcome,
          evidenceLocator: review.evidenceLocator,
          note: review.note,
          reviewer: review.reviewer,
          reviewedAt: review.reviewedAt,
          matchStatus: item.matchStatus ?? null,
          document: item.document ?? null,
        },
        policy: { humanReviewRequired: true, automaticApproval: false, catalogMutationAllowed: false },
      });
    },
  };
}
