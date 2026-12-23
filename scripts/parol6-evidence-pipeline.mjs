import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { evaluateEvidencePackageRights } from "./evidence-package-rights-adapter.mjs";
import { bindAcquisitionToExtraction } from "./evidence-acquisition-extraction-adapter.mjs";
import { buildEvidenceMatchingReport } from "./evidence-matching-review-engine.mjs";
import { buildEvidenceMatchingReviewQueue } from "./evidence-matching-review-queue.mjs";
import { verifyEvidenceCandidate } from "./autonomous-evidence-verifier.mjs";

const sha = (value) => createHash("sha256").update(value).digest("hex").slice(0, 24);

function pagesFromLocator(locator) {
  const pages = new Set();
  const pattern = /pp?\.\s*(\d+)(?:\s*[–—-]\s*(\d+))?/gi;
  for (const match of String(locator ?? "").matchAll(pattern)) {
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end - start > 20) continue;
    for (let page = start; page <= end; page++) pages.add(page);
  }
  return pages;
}

const semanticTokens = (value) => String(value ?? "").normalize("NFKC").toLowerCase()
  .replace(/\btwo\b/g, "2").replace(/\bone\b/g, "1")
  .match(/[a-z]+|\d+(?:\.\d+)?/g) ?? [];

function verifyPackageQualifierEvidence(packageClaim, document) {
  const required = Array.isArray(packageClaim?.qualifierEvidence) ? packageClaim.qualifierEvidence : [];
  if (packageClaim?.qualifier && required.length === 0) {
    return { status: "insufficient_evidence", reasonCode: "PACKAGE_QUALIFIER_LOCATOR_MISSING" };
  }
  for (const item of required) {
    const page = Array.isArray(document?.pages)
      ? document.pages.find((entry) => entry?.page === item.page)?.text
      : null;
    if (typeof page !== "string") {
      return { status: "insufficient_evidence", reasonCode: "PACKAGE_QUALIFIER_PAGE_UNAVAILABLE", page: item.page };
    }
    const expected = semanticTokens(item.requiredText);
    const actual = new Set(semanticTokens(page));
    const missing = expected.filter((token) => !actual.has(token));
    if (missing.length) {
      return { status: "not_fully_supported", reasonCode: "PACKAGE_QUALIFIER_NOT_SUPPORTED", page: item.page, missingTokens: [...new Set(missing)] };
    }
  }
  return { status: "supported", reasonCode: null };
}

export function compareCandidateToPackageClaim(candidate, packageClaim, document = null) {
  const expected = semanticTokens(packageClaim?.value);
  const actual = semanticTokens(candidate?.extractedValue);
  if (!actual.length || !expected.length) {
    return { status: "insufficient_evidence", reasonCode: "PACKAGE_CLAIM_TEXT_MISSING" };
  }

  // Detailed speed rows are child facts explicitly registered under the package's
  // Speed limits claim. The row must match its registered label, page and exact
  // numeric/text payload; the independent PDF locator verifier is still mandatory.
  if (["joint_speed_limits", "tool_speed_limits"].includes(candidate.field)) {
    const row = packageClaim?.tableRows?.find((item) =>
      item.field === candidate.field &&
      String(item.label).toLowerCase() === String(candidate.fieldLabel ?? "").toLowerCase() &&
      item.page === candidate.evidenceLocator?.page);
    if (!row) {
      return { status: "not_fully_supported", reasonCode: "PACKAGE_SPEED_TABLE_ROW_NOT_REGISTERED" };
    }
    const rowTokens = semanticTokens(row.value);
    if (actual.join("|") !== rowTokens.join("|")) {
      return { status: "not_fully_supported", reasonCode: "PACKAGE_SPEED_TABLE_ROW_VALUE_MISMATCH" };
    }
  } else {
    const expectedNumbers = new Set(expected.filter((token) => /^\d/.test(token)));
    // Numeric tokens explicitly present in a registered qualifier (for example,
    // "axis of joint 1") are contextual, not additional measured values. Their
    // presence is independently verified at the qualifier's registered PDF page.
    const qualifierNumbers = new Set((packageClaim?.qualifierEvidence ?? [])
      .flatMap((item) => semanticTokens(item.requiredText).filter((token) => /^\d/.test(token))));
    const actualNumbers = new Set(actual.filter((token) => /^\d/.test(token) && (expectedNumbers.has(token) || !qualifierNumbers.has(token))));
    const missingNumbers = [...actualNumbers].filter((token) => !expectedNumbers.has(token));
    const uncoveredClaimNumbers = [...expectedNumbers].filter((token) => !actualNumbers.has(token));
    if (missingNumbers.length && candidate.field !== "joint_ranges") {
      return { status: "not_fully_supported", reasonCode: "PACKAGE_CLAIM_NUMERIC_FACTS_NOT_COVERED", missingTokens: missingNumbers };
    }
    if (uncoveredClaimNumbers.length && candidate.field !== "joint_ranges") {
      return { status: "not_fully_supported", reasonCode: "CANDIDATE_MISSING_PACKAGE_NUMERIC_FACTS", missingTokens: uncoveredClaimNumbers };
    }
    // A joint-range candidate is one row of the package's combined six-joint claim.
    if (candidate.field !== "joint_ranges") {
      const stopWords = new Set(["the", "a", "an", "to", "of", "and", "but", "from", "at", "on", "across", "with", "for", "in", "by", "see", "section", "measured"]);
      const expectedWords = new Set(expected.filter((token) => /^[a-z]+$/.test(token) && !stopWords.has(token)));
      const actualWords = new Set(actual.filter((token) => /^[a-z]+$/.test(token) && !stopWords.has(token)));
      const missingWords = [...expectedWords].filter((token) => !actualWords.has(token));
      if (missingWords.length) {
        return { status: "not_fully_supported", reasonCode: "PACKAGE_CLAIM_TERMS_NOT_COVERED", missingTokens: missingWords };
      }
    } else if (!actualNumbers.size) {
      return { status: "insufficient_evidence", reasonCode: "JOINT_RANGE_NUMERIC_VALUE_MISSING" };
    }
  }

  const qualifier = verifyPackageQualifierEvidence(packageClaim, document);
  if (qualifier.status !== "supported") return qualifier;
  return { status: "supported", reasonCode: null, missingTokens: [] };
}

function toMatchingClaims(evidencePackage) {
  const claims = [];
  for (const [index, item] of evidencePackage.extraction.claims.entries()) {
    const base = {
      modelId: "parol6",
      model: "PAROL6",
      value: item.value,
      unit: "",
      configurationId: null,
      sourceId: evidencePackage.document.sourceId,
      sourceUrl: evidencePackage.document.sourceUrl,
    };
    const split = item.field === "Speed limits"
      ? [
          { specification: "joint_speed_limits", value: item.value },
          { specification: "tool_speed_limits", value: item.value },
        ]
      : [{ specification: item.field, value: item.value }];
    for (const [part, spec] of split.entries()) {
      claims.push({
        claimId: sha([evidencePackage.id, index, item.field, part].join("|")),
        ...base,
        specification: spec.specification,
        value: spec.value,
        packageClaimIndex: index,
        packageField: item.field,
        packageLocator: item.locator,
        packageQualifier: item.qualifier ?? null,
      });
    }
  }
  return claims;
}

/**
 * Read-only PAROL6 pilot bridge:
 * Evidence Package -> scoped Rights Decision -> Acquisition Binding -> Extraction -> Matching -> Review Queue.
 * The caller must provide extraction output generated from the exact local PDF.
 */
export function runParol6EvidencePipeline({
  evidencePackage,
  canonicalSource,
  db,
  extractionReport,
  acquisitionReport,
  document = null,
  now = new Date().toISOString(),
} = {}) {
  if (!evidencePackage?.document || !Array.isArray(evidencePackage?.extraction?.claims) ||
      !canonicalSource || !db || !extractionReport?.document || !Array.isArray(extractionReport.candidates) || !acquisitionReport) {
    throw new TypeError("PAROL6 pipeline requires the package, canonical source, database, acquisition receipt, and extraction report.");
  }

  // Resolve rights only from the canonical database supplied to this run.
  // A caller-provided object must never be able to elevate permissions.
  if (!Array.isArray(db.sources)) {
    throw new TypeError("PAROL6 pipeline requires the canonical Source Registry in db.sources.");
  }
  const canonicalMatches = db.sources.filter((item) => item?.id === evidencePackage.document.sourceId);
  if (canonicalMatches.length !== 1) {
    throw new Error("PAROL6 pipeline requires exactly one canonical Source Registry record for the package source.");
  }
  if (!isDeepStrictEqual(canonicalSource, canonicalMatches[0])) {
    throw new Error("PAROL6 caller-supplied source differs from the canonical Source Registry record.");
  }
  const resolvedCanonicalSource = canonicalMatches[0];

  const rightsDecision = evaluateEvidencePackageRights({
    evidencePackage, canonicalSource: resolvedCanonicalSource, operation: "PROCESS", now,
  });
  if (rightsDecision.status !== "APPROVED") {
    throw new Error("PAROL6 processing blocked by Rights Decision Engine: " + rightsDecision.reasonCodes.join(", "));
  }

  const expectedSha = evidencePackage.document.sha256?.toLowerCase();
  // Reject malformed or cross-source candidates before receipt binding can quarantine them.
  // This preserves a precise fail-closed diagnostic without accepting any candidate.
  for (const candidate of extractionReport.candidates) {
    if (candidate.documentSha256?.toLowerCase() !== expectedSha ||
        candidate.sourceId !== evidencePackage.document.sourceId ||
        candidate.modelId !== "parol6" ||
        !candidate.evidenceLocator || !Number.isInteger(candidate.evidenceLocator.page)) {
      throw new Error("PAROL6 extraction candidate has missing or mismatched document/source/model identity or locator.");
    }
  }

  const acquisitionBinding = bindAcquisitionToExtraction({ acquisitionReport, extractionReport });
  if (acquisitionBinding.status !== "bound_for_review") {
    throw new Error("PAROL6 acquisition-to-extraction binding failed: " +
      acquisitionBinding.reasonCodes.join(", ") + "; quarantinedCandidates=" +
      acquisitionBinding.candidateCounts.quarantined + ".");
  }
  if (acquisitionBinding.sourceId !== evidencePackage.document.sourceId ||
      acquisitionBinding.documentId !== evidencePackage.id ||
      acquisitionBinding.documentSha256 !== expectedSha ||
      acquisitionReport.localDocument?.sourceCaptureMethod !== evidencePackage.document.sourceCaptureMethod ||
      acquisitionReport.localDocument?.sourceCaptureTimestamp !== evidencePackage.document.sourceCaptureTimestamp ||
      acquisitionReport.localDocument?.sourceCaptureTimestampStatus !== evidencePackage.document.sourceCaptureTimestampStatus) {
    throw new Error("PAROL6 acquisition receipt identity or capture provenance differs from the Evidence Package.");
  }
  const extractedSha = extractionReport.document.sha256?.toLowerCase();
  if (!expectedSha || expectedSha !== extractedSha) {
    throw new Error("PAROL6 extraction report does not match the Evidence Package document SHA-256.");
  }
  if (extractionReport.document.sourceId !== evidencePackage.document.sourceId ||
      extractionReport.document.sourceUrl !== evidencePackage.document.sourceUrl) {
    throw new Error("PAROL6 extraction report source identity does not match the Evidence Package.");
  }
  if (extractionReport.document.pageCount !== evidencePackage.document.pageCount) {
    throw new Error("PAROL6 extraction report page count does not match the Evidence Package.");
  }
  const claims = toMatchingClaims(evidencePackage);
  const sourceReport = { claims };
  const matchingReport = buildEvidenceMatchingReport(db, sourceReport, [extractionReport], [], Date.parse(now));

  // Resolve each matching result back to its exact extraction candidate and
  // normalized Evidence Package claim before verifying the candidate's PDF page.
  const candidateById = new Map(extractionReport.candidates.map((candidate) => [candidate.candidateId, candidate]));
  const claimById = new Map(claims.map((claim) => [claim.claimId, claim]));
  const sourcePageVerification = matchingReport.matches.map((match) => {
    const candidate = candidateById.get(match.candidateId);
    const linkedClaim = claimById.get(match.claimId);
    const linkage = {
      matchId: match.matchId,
      candidateId: match.candidateId ?? null,
      claimId: match.claimId,
      packageClaimIndex: linkedClaim?.packageClaimIndex ?? null,
      packageField: linkedClaim?.packageField ?? null,
      matchingStatus: match.status,
      claimLinked: Boolean(candidate && linkedClaim),
    };
    if (!candidate || !linkedClaim || !document) {
      return {
        ...linkage,
        status: "insufficient_evidence",
        reasonCodes: [!candidate ? "MATCH_CANDIDATE_NOT_FOUND" : !linkedClaim ? "PACKAGE_CLAIM_LINK_NOT_FOUND" : "SOURCE_DOCUMENT_CONTEXT_NOT_PROVIDED"],
        details: {},
        factualVerificationPerformed: false,
        automaticApproval: false,
        publicationEligible: false,
        catalogMutationAllowed: false,
        catalogMutated: false,
      };
    }
    const verification = verifyEvidenceCandidate({
      candidate,
      document,
      claim: {
        modelId: linkedClaim.modelId,
        configurationId: linkedClaim.configurationId,
      },
    });
    const packageClaim = evidencePackage.extraction.claims[linkedClaim.packageClaimIndex];
    const packageClaimComparison = compareCandidateToPackageClaim(candidate, packageClaim, document);
    return {
      ...linkage,
      ...verification,
      packageClaimComparison,
      packageClaimSupported: packageClaimComparison.status === "supported",
      // Source-page verification and package-claim semantic coverage are separate gates.
      status: verification.status === "verified" && packageClaimComparison.status !== "supported"
        ? "insufficient_evidence"
        : verification.status,
      reasonCodes: verification.status === "verified" && packageClaimComparison.status !== "supported"
        ? [...verification.reasonCodes, packageClaimComparison.reasonCode]
        : verification.reasonCodes,
    };
  });
  const sourcePageVerificationSummary = {
    total: sourcePageVerification.length,
    verified: sourcePageVerification.filter((item) => item.status === "verified").length,
    contradicted: sourcePageVerification.filter((item) => item.status === "contradicted").length,
    insufficientEvidence: sourcePageVerification.filter((item) => item.status === "insufficient_evidence").length,
    unlinked: sourcePageVerification.filter((item) => !item.claimLinked).length,
  };

  // Close routine claim-by-claim review only when BOTH independent automated
  // gates pass: exact source-page verification and package-claim coverage.
  // This is a factual evidence resolution, never catalog approval/publication.
  const verificationByMatchId = new Map(sourcePageVerification.map((item) => [item.matchId, item]));
  matchingReport.matches = matchingReport.matches.map((match) => {
    const verification = verificationByMatchId.get(match.matchId);
    const independentlyVerified = verification?.status === "verified" &&
      verification.packageClaimSupported === true;
    return {
      ...match,
      preVerificationStatus: match.status,
      autonomousVerification: verification ?? null,
      status: independentlyVerified ? "autonomously_verified" : match.status,
      reviewRequired: !independentlyVerified,
      catalogMutationAllowed: false,
    };
  });
  matchingReport.counts.autonomouslyVerified = matchingReport.matches.filter(
    (match) => match.status === "autonomously_verified",
  ).length;
  matchingReport.counts.exceptionReviewRequired = matchingReport.matches.filter(
    (match) => match.reviewRequired === true,
  ).length;
  const reviewQueue = buildEvidenceMatchingReviewQueue(matchingReport);

  const claimCoverage = evidencePackage.extraction.claims.map((claim, index) => {
    const claimMatches = matchingReport.matches.filter((match) => match.catalog?.modelId === "parol6" &&
      match.claimId && claims.some((item) => item.claimId === match.claimId && item.packageClaimIndex === index));
    const allowedPages = pagesFromLocator(claim.locator);
    const locatedMatches = claimMatches.filter((match) => {
      const evidence = match.evidence;
      return evidence?.documentSha256?.toLowerCase() === expectedSha &&
        Number.isInteger(evidence?.evidenceLocator?.page) &&
        allowedPages.has(evidence.evidenceLocator.page);
    });
    return {
      packageClaimIndex: index,
      field: claim.field,
      locator: claim.locator,
      candidateComparisons: claimMatches.length,
      locatedComparisons: locatedMatches.length,
      covered: locatedMatches.length > 0,
    };
  });

  const uncovered = claimCoverage.filter((item) => !item.covered);
  if (uncovered.length) {
    throw new Error("PAROL6 extraction-to-matching locator coverage incomplete: " +
      uncovered.map((item) => item.field).join(", "));
  }
  if (matchingReport.counts.noMatchingEvidence !== 0) {
    const missing = matchingReport.matches
      .filter((match) => match.status === "no_matching_evidence")
      .map((match) => `${match.catalog?.specification ?? "unknown"} [${match.catalog?.modelId ?? "unknown"}]`);
    throw new Error("PAROL6 pipeline produced claims without matching evidence: " +
      missing.join("; ") + ` (count=${matchingReport.counts.noMatchingEvidence}).`);
  }

  return {
    pipelineVersion: "1.0.0",
    packageId: evidencePackage.id,
    sourceId: evidencePackage.document.sourceId,
    documentSha256: expectedSha,
    rightsDecision,
    acquisitionBinding: {
      status: acquisitionBinding.status,
      boundCandidates: acquisitionBinding.candidateCounts.boundForReview,
      quarantinedCandidates: acquisitionBinding.candidateCounts.quarantined,
      publicationEligible: acquisitionBinding.policy.publicationEligible,
    },
    extraction: {
      pages: extractionReport.counts.pages,
      candidates: extractionReport.counts.candidates,
      fields: extractionReport.counts.candidateFields,
    },
    coverage: {
      packageClaims: evidencePackage.extraction.claims.length,
      normalizedMatchingClaims: claims.length,
      coveredPackageClaims: claimCoverage.filter((item) => item.covered).length,
      uncoveredPackageClaims: uncovered.length,
      details: claimCoverage,
    },
    matchingReport,
    reviewQueue,
    sourcePageVerification,
    sourcePageVerificationSummary,
    policy: {
      pilotOnly: true,
      processingOnly: true,
      humanReviewRequired: false,
      humanReviewRequiredForUnresolvedExceptions: true,
      routineClaimByClaimHumanReview: false,
      sourcePageVerificationPerformed: Boolean(document),
      sourcePageVerificationExceptions: sourcePageVerificationSummary.contradicted + sourcePageVerificationSummary.insufficientEvidence,
      automaticApproval: false,
      automaticPublication: false,
      catalogMutationAllowed: false,
      catalogMutated: false,
    },
  };
}
