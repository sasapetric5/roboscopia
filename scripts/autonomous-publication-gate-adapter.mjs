import { REQUIRED_PUBLICATION_GATES } from "./publication-readiness-engine.mjs";

const HASH = /^[a-f0-9]{64}$/i;
const REQUIRED_QUALITY_GATES = Object.freeze([
  "content", "seo", "internal_links", "external_sources",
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

/**
 * Builds three publication gates from existing source verification, evidence matching
 * and exact-asset Rights Engine decisions. Other seven gates must come from their
 * own independent quality evaluators. Missing or ambiguous inputs fail closed.
 */
export function buildAutonomousPublicationGates({
  candidate,
  sourceVerificationReport,
  matchingReport,
  rightsDecisions = [],
  qualityGates = {},
} = {}) {
  if (!candidate || typeof candidate.id !== "string" ||
      !Array.isArray(candidate.claims) || !Array.isArray(candidate.mediaAssets)) {
    throw new TypeError("candidate must contain id, claims and mediaAssets");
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

  const rightsByAsset = new Map(rightsDecisions
    .filter(item => item && typeof item.assetId === "string" && item.operation === "PUBLIC_DISPLAY")
    .map(item => [item.assetId, item.decision]));
  const assetsCleared = candidate.mediaAssets.filter(asset => {
    const decision = rightsByAsset.get(asset.id);
    return decision?.status === "APPROVED" &&
      decision.operation === "PUBLIC_DISPLAY" &&
      decision.evidence?.assetId === asset.id &&
      decision.evidence?.documentId === asset.documentId &&
      typeof asset.sha256 === "string" && HASH.test(asset.sha256) &&
      decision.evidence?.evidenceSha256?.toLowerCase() === asset.sha256.toLowerCase();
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
      mediaPass ? "Every media asset has an exact-hash PUBLIC_DISPLAY approval." : "One or more media assets lack exact-asset public-display approval."),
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
      missingGateFailsClosed: true,
      catalogMutationAllowed: false,
    },
  };
}
