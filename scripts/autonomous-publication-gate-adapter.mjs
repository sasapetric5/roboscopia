import { REQUIRED_PUBLICATION_GATES } from "./publication-readiness-engine.mjs";

const HASH = /^[a-f0-9]{64}$/i;
const REQUIRED_QUALITY_GATES = Object.freeze([
  "content", "publication_rights", "seo", "internal_links", "external_sources",
  "security", "duplicates", "freshness",
]);
const VALID_GATE_STATES = new Set(["passed", "needs_verification", "failed", "quarantine"]);

function gate(status, reasonCodes = [], details = "") {
  return { status, reasonCodes, details };
}
function supportedClaim(claim, sourceClaims, sources, matches) {
  const reviewed = sourceClaims.get(claim.claimId);
  if (!reviewed || reviewed.outcome !== "supported" ||
      !reviewed.evidenceLocator?.trim() || !reviewed.reviewedBy?.trim() ||
      !Number.isFinite(Date.parse(reviewed.reviewedAt)) ||
      reviewed.sourceId !== claim.sourceId) return false;

  const source = sources.get(claim.sourceId);
  if (!source || source.sourceReviewStatus !== "verified") return false;

  const candidates = matches.filter(match =>
    match.claimId === claim.claimId &&
    match.status === "value_match_unverified" &&
    ["equal", "equal_converted"].includes(match.valueComparison) &&
    match.identity?.sameModel === true &&
    match.identity?.sameSourceId === true &&
    match.evidence?.exactMatch === true &&
    match.evidence?.modelId === claim.modelId &&
    match.evidence?.sourceId === claim.sourceId &&
    HASH.test(match.evidence?.documentSha256 ?? "") &&
    typeof match.evidence?.evidenceQuote === "string" && match.evidence.evidenceQuote.trim() &&
    typeof match.evidence?.evidenceLocator === "string" && match.evidence.evidenceLocator.trim()
  );
  return candidates.length === 1;
}

function exactScopeApproval(asset, decisions, directDecisionCount) {
  const matches = decisions.filter(item =>
    item && item.operation === "commercial_display" &&
    item.asset?.assetId === asset.id
  );
  if (directDecisionCount !== 0 || matches.length !== 1) return false;
  const decision = matches[0];
  return decision.status === "APPROVED" &&
    decision.asset.documentId === asset.documentId &&
    HASH.test(asset.sha256 ?? "") &&
    decision.asset.sha256?.toLowerCase() === asset.sha256.toLowerCase();
}

/**
 * Builds publication gates from source verification, evidence matching and
 * exact-asset rights decisions. Media operation-scope approvals can be passed
 * directly, but only an APPROVED commercial_display decision with matching
 * asset ID, document ID and SHA-256 can satisfy the media gate. RESTRICTED
 * decisions remain blocked until their conditions are independently resolved.
 */
export function buildAutonomousPublicationGates({
  candidate,
  sourceVerificationReport,
  matchingReport,
  rightsDecisions = [],
  mediaOperationDecisions = [],
  qualityGates = {},
} = {}) {
  if (!candidate || typeof candidate.id !== "string" ||
      !Array.isArray(candidate.claims) || !Array.isArray(candidate.mediaAssets)) {
    throw new TypeError("candidate must contain id, claims and mediaAssets");
  }
  if (!Array.isArray(rightsDecisions) || !Array.isArray(mediaOperationDecisions)) {
    throw new TypeError("rightsDecisions and mediaOperationDecisions must be arrays");
  }
  if (!sourceVerificationReport || !Array.isArray(sourceVerificationReport.claims) ||
      !Array.isArray(sourceVerificationReport.sources) ||
      !matchingReport || !Array.isArray(matchingReport.matches) ||
      matchingReport.policy?.catalogMutated !== false ||
      matchingReport.policy?.automaticApproval !== false) {
    throw new TypeError("valid read-only source verification and evidence matching reports are required");
  }

  const sourceClaims = new Map(sourceVerificationReport.claims.map(item => [item.claimId, item]));
  const sources = new Map(sourceVerificationReport.sources.map(item => [item.sourceId, item]));
  const verifiedClaims = candidate.claims.filter(claim =>
    supportedClaim(claim, sourceClaims, sources, matchingReport.matches));
  const factsPass = candidate.claims.length > 0 && verifiedClaims.length === candidate.claims.length;
  const provenancePass = candidate.claims.length > 0 && candidate.claims.every(claim => {
    const source = sources.get(claim.sourceId);
    return typeof claim.sourceUrl === "string" && claim.sourceUrl.startsWith("https://") &&
      source?.sourceReviewStatus === "verified";
  });

  const directRightsByAsset = new Map();
  for (const item of rightsDecisions) {
    if (!item || typeof item.assetId !== "string" || item.operation !== "PUBLIC_DISPLAY") continue;
    const list = directRightsByAsset.get(item.assetId) ?? [];
    list.push(item.decision);
    directRightsByAsset.set(item.assetId, list);
  }
  const assetsCleared = candidate.mediaAssets.filter(asset => {
    const direct = directRightsByAsset.get(asset.id) ?? [];
    const directApproved = direct.length === 1 &&
      direct[0]?.status === "APPROVED" &&
      direct[0].operation === "PUBLIC_DISPLAY" &&
      direct[0].evidence?.assetId === asset.id &&
      direct[0].evidence?.documentId === asset.documentId &&
      HASH.test(asset.sha256 ?? "") &&
      direct[0].evidence?.evidenceSha256?.toLowerCase() === asset.sha256.toLowerCase();
    return direct.length === 1
      ? directApproved
      : direct.length === 0 && exactScopeApproval(asset, mediaOperationDecisions, direct.length);
  });
  const mediaPass = assetsCleared.length === candidate.mediaAssets.length;

  const gates = {
    facts: gate(factsPass ? "passed" : "needs_verification",
      factsPass ? [] : ["CLAIMS_NOT_ALL_SUPPORTED_BY_UNIQUE_VERIFIED_EVIDENCE"],
      factsPass ? "Every claim has one unique exact match and a supported source-verification decision." : "At least one claim lacks a unique exact match or a supported source-verification decision."),
    provenance: gate(provenancePass ? "passed" : "needs_verification",
      provenancePass ? [] : ["CLAIM_SOURCE_PROVENANCE_INCOMPLETE"],
      provenancePass ? "Every claim links to a verified source registry entry." : "At least one claim lacks a verified source and HTTPS provenance."),
    media_rights: gate(mediaPass ? "passed" : "failed",
      mediaPass ? [] : ["ASSET_PUBLIC_DISPLAY_RIGHTS_NOT_APPROVED"],
      mediaPass ? "Every media asset has an exact-hash PUBLIC_DISPLAY or commercial_display approval." : "One or more media assets lack exact-asset commercial display approval."),
  };

  for (const name of REQUIRED_QUALITY_GATES) {
    const report = qualityGates[name];
    if (!report || !VALID_GATE_STATES.has(report.status)) {
      gates[name] = gate("needs_verification", ["INDEPENDENT_QUALITY_GATE_REPORT_MISSING"],
        "An independent quality evaluator did not provide a valid report.");
    } else {
      gates[name] = {
        status: report.status,
        reasonCodes: Array.isArray(report.reasonCodes) ? report.reasonCodes : [],
        details: typeof report.details === "string" ? report.details.slice(0, 500) : "",
      };
    }
  }

  return {
    schemaVersion: "1.0.0",
    candidateId: candidate.id,
    gates,
    metrics: {
      claims: candidate.claims.length,
      claimsSupported: verifiedClaims.length,
      mediaAssets: candidate.mediaAssets.length,
      mediaAssetsRightsCleared: assetsCleared.length,
      independentQualityGatesSupplied: REQUIRED_QUALITY_GATES.filter(name =>
        Boolean(qualityGates[name] && VALID_GATE_STATES.has(qualityGates[name].status))).length,
    },
    policy: {
      sourceVerificationRequired: true,
      uniqueExactEvidenceMatchRequired: true,
      priorSupportedClaimDecisionRequired: true,
      perAssetPublicDisplayRightsRequired: true,
      exactCommercialDisplayScopeRequired: true,
      missingGateFailsClosed: true,
      catalogMutationAllowed: false,
    },
  };
}
