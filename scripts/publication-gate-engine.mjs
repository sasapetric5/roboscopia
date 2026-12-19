/**
 * ROBOSCOPIA Unified Publication Gate
 *
 * Pure, fail-closed decision engine. It does not publish, mutate catalogs,
 * acquire documents, grant rights, or convert ingestion eligibility into
 * factual verification.
 */

const SHA256 = /^[a-f0-9]{64}$/i;
const PASS = "APPROVED_FOR_PUBLICATION";

function decision(status, reasons, candidateId = null) {
  return {
    engineVersion: "1.0.0",
    candidateId,
    status,
    reasonCodes: [...new Set(reasons)],
    publicationAllowed: status === PASS,
    catalogMutationAllowed: false,
    publicationPerformed: false,
    humanReviewRequired: status === "QUARANTINED_EXCEPTION"
  };
}

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Required candidate shape:
 * {
 *   candidateId,
 *   identity: { status: "confirmed"|"ambiguous"|"pending", modelId,
 *               configurationStatus: "confirmed"|"not_required"|"ambiguous"|"pending" },
 *   claims: [{ claimId, factualStatus: "verified", evidenceStatus: "verified",
 *              sourceId, documentSha256, locator }],
 *   conflicts: { status: "none"|"unresolved"|"pending" },
 *   assetRights: [{ assetId, operation: "PUBLIC_DISPLAY",
 *                   status: "APPROVED"|"RESTRICTED"|"QUARANTINED",
 *                   conditionsSatisfied: boolean }],
 *   schemaValidation: { status: "valid"|"invalid"|"pending" }
 * }
 *
 * "pending" means automated enrichment/retry is still possible. Explicit
 * ambiguity, unresolved conflict, denied/unclear rights or invalid data are
 * quarantined. Only explicit positive outcomes can pass.
 */
export function evaluatePublicationGate(candidate = {}) {
  const candidateId = hasText(candidate.candidateId) ? candidate.candidateId : null;
  const retry = [];
  const exceptions = [];

  if (!candidateId) retry.push("CANDIDATE_ID_MISSING");

  const identity = candidate.identity;
  if (identity?.status === "ambiguous" || identity?.configurationStatus === "ambiguous") {
    exceptions.push("MODEL_OR_CONFIGURATION_AMBIGUOUS");
  } else if (identity?.status !== "confirmed" ||
      !hasText(identity?.modelId) ||
      !["confirmed", "not_required"].includes(identity?.configurationStatus)) {
    retry.push("MODEL_IDENTITY_OR_CONFIGURATION_NOT_CONFIRMED");
  }

  if (!Array.isArray(candidate.claims) || candidate.claims.length === 0) {
    retry.push("PUBLIC_CLAIMS_MISSING");
  } else {
    const claimIds = new Set();
    for (const claim of candidate.claims) {
      if (!claim || typeof claim !== "object" || Array.isArray(claim)) {
        retry.push("INVALID_OR_INCOMPLETE_PUBLIC_CLAIM");
        continue;
      }
      if (!hasText(claim.claimId) || claimIds.has(claim.claimId)) {
        exceptions.push("CLAIM_ID_MISSING_OR_DUPLICATED");
      } else {
        claimIds.add(claim.claimId);
      }
      if (claim.factualStatus === "contradicted" || claim.factualStatus === "conflicted") {
        exceptions.push("FACTUAL_CLAIM_CONTRADICTED_OR_CONFLICTED");
      } else if (claim.factualStatus !== "verified") {
        retry.push("FACTUAL_CLAIM_NOT_VERIFIED");
      }
      if (claim.evidenceStatus === "invalid" || claim.evidenceStatus === "tampered") {
        exceptions.push("EVIDENCE_INTEGRITY_FAILURE");
      } else if (claim.evidenceStatus !== "verified" ||
          !hasText(claim.sourceId) ||
          !SHA256.test(claim.documentSha256 ?? "") ||
          !hasText(claim.locator)) {
        retry.push("TRACEABLE_EVIDENCE_INCOMPLETE");
      }
    }
  }

  if (candidate.conflicts?.status === "unresolved") {
    exceptions.push("UNRESOLVED_MATERIAL_CONFLICT");
  } else if (candidate.conflicts?.status !== "none") {
    retry.push("CONFLICT_ANALYSIS_INCOMPLETE");
  }

  if (!Array.isArray(candidate.assetRights)) {
    retry.push("ASSET_RIGHTS_DECISIONS_MISSING");
  } else {
    const assetIds = new Set();
    for (const item of candidate.assetRights) {
      if (!item || typeof item !== "object" || Array.isArray(item) ||
          !hasText(item.assetId) || assetIds.has(item.assetId)) {
        exceptions.push("ASSET_RIGHTS_SCOPE_MISSING_OR_DUPLICATED");
        continue;
      }
      assetIds.add(item.assetId);
      if (item.operation !== "PUBLIC_DISPLAY") {
        exceptions.push("ASSET_RIGHTS_OPERATION_SCOPE_MISMATCH");
      } else if (item.status === "QUARANTINED" || item.status === "DENIED") {
        exceptions.push("PUBLIC_DISPLAY_RIGHTS_UNCLEARED");
      } else if (!["APPROVED", "RESTRICTED"].includes(item.status) ||
          (item.status === "RESTRICTED" && item.conditionsSatisfied !== true)) {
        retry.push("PUBLIC_DISPLAY_RIGHTS_NOT_EXPLICITLY_CLEARED");
      }
    }
  }

  if (candidate.schemaValidation?.status === "invalid") {
    exceptions.push("PUBLICATION_SCHEMA_INVALID");
  } else if (candidate.schemaValidation?.status !== "valid") {
    retry.push("PUBLICATION_SCHEMA_VALIDATION_PENDING");
  }

  if (exceptions.length) {
    return decision("QUARANTINED_EXCEPTION", exceptions, candidateId);
  }
  if (retry.length) {
    return decision("AUTOMATED_ENRICHMENT_RETRY", retry, candidateId);
  }
  return decision(PASS, [], candidateId);
}

export const PUBLICATION_GATE_VERSION = "1.0.0";
