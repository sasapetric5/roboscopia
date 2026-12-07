import { createHash } from "node:crypto";
import { evaluateEvidencePackageRights } from "./evidence-package-rights-adapter.mjs";
import { buildEvidenceMatchingReport } from "./evidence-matching-review-engine.mjs";
import { buildEvidenceMatchingReviewQueue } from "./evidence-matching-review-queue.mjs";
import { atomizeParol6Claims } from "./parol6-claim-atomizer.mjs";
import { validateParol6AtomEvidence } from "./parol6-atom-evidence-validator.mjs";
import { evaluateEvidencePublicationPolicy } from "./evidence-publication-policy-engine.mjs";
import { evaluatePublicationReadiness } from "./publication-readiness-engine.mjs";
import { evaluateFactualVerification } from "./factual-verification-engine.mjs";
import { evaluateRightsPublicationGate } from "./rights-publication-gate.mjs";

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

function toMatchingClaims(evidencePackage) {
  const claims = [];
  for (const [index, item] of evidencePackage.extraction.claims.entries()) {
    const base = {
      modelId: "parol6-pilot",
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
 * Evidence Package -> scoped Rights Decision -> Extraction report -> Matching -> Review Queue.
 * The caller must provide extraction output generated from the exact local PDF.
 */
export function runParol6EvidencePipeline({
  evidencePackage,
  canonicalSource,
  db,
  extractionReport,
  now = new Date().toISOString(),
} = {}) {
  if (!evidencePackage?.document || !Array.isArray(evidencePackage?.extraction?.claims) ||
      !canonicalSource || !db || !extractionReport?.document || !Array.isArray(extractionReport.candidates)) {
    throw new TypeError("PAROL6 pipeline requires the package, canonical source, database, and extraction report.");
  }

  const rightsDecision = evaluateEvidencePackageRights({
    evidencePackage, canonicalSource, operation: "PROCESS", now,
  });
  if (rightsDecision.status !== "APPROVED") {
    throw new Error("PAROL6 processing blocked by Rights Decision Engine: " + rightsDecision.reasonCodes.join(", "));
  }

  const expectedSha = evidencePackage.document.sha256?.toLowerCase();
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
  for (const candidate of extractionReport.candidates) {
    if (candidate.documentSha256?.toLowerCase() !== expectedSha ||
        candidate.sourceId !== evidencePackage.document.sourceId ||
        candidate.modelId !== "parol6-pilot" ||
        !candidate.evidenceLocator || !Number.isInteger(candidate.evidenceLocator.page)) {
      throw new Error("PAROL6 extraction candidate has missing or mismatched document/source/model identity or locator.");
    }
  }

  const atomization = atomizeParol6Claims(evidencePackage);
  // Validate every atom, not only the speed-limit subset. Missing atom-level
  // extraction is explicitly recorded as unresolved; it is never counted as passed.
  const atomEvidenceValidation = atomization.atoms.map((atom) => {
    const candidate = extractionReport.candidates.find((item) => item.atomSpecification === atom.specification);
    if (!candidate) {
      return {
        atomId: atom.atomId,
        specification: atom.specification,
        status: "unresolved",
        reasons: ["NO_ATOM_LEVEL_EXTRACTION_CANDIDATE"],
        reviewRequired: true,
        factualVerification: "not_performed",
        publicationEligible: false,
        catalogMutationAllowed: false,
      };
    }
    return {
      ...validateParol6AtomEvidence(atom, candidate, {
        documentSha256: expectedSha,
        sourceId: evidencePackage.document.sourceId,
        modelId: "parol6-pilot",
        allowedPages: [...pagesFromLocator(atom.sourceLocator)],
      }),
      specification: atom.specification,
      evidenceLocator: candidate.evidenceLocator,
      evidenceQuote: candidate.evidenceQuote,
    };
  });
  const claims = toMatchingClaims(evidencePackage);
  const sourceReport = { claims };
  const matchingReport = buildEvidenceMatchingReport(db, sourceReport, [extractionReport], [], Date.parse(now));
  const reviewQueue = buildEvidenceMatchingReviewQueue(matchingReport);

  const claimCoverage = evidencePackage.extraction.claims.map((claim, index) => {
    const claimMatches = matchingReport.matches.filter((match) => match.catalog?.modelId === "parol6-pilot" &&
      match.claimId && claims.some((item) => item.claimId === match.claimId && item.packageClaimIndex === index));
    const allowedPages = pagesFromLocator(claim.locator);
    const locatedMatches = claimMatches.filter((match) => {
      const evidence = match.evidence;
      return evidence?.documentSha256?.toLowerCase() === expectedSha &&
        evidence?.sourceId === evidencePackage.document.sourceId &&
        evidence?.modelId === "parol6-pilot" &&
        evidence?.modelMentionStatus === "mention_found" &&
        typeof evidence?.evidenceQuote === "string" && evidence.evidenceQuote.trim().length > 0 &&
        Number.isInteger(evidence?.evidenceLocator?.page) &&
        allowedPages.has(evidence.evidenceLocator.page);
    });
    return {
      packageClaimIndex: index,
      field: claim.field,
      locator: claim.locator,
      candidateComparisons: claimMatches.length,
      locatedComparisons: locatedMatches.length,
      comparisonStatuses: [...new Set(claimMatches.map((match) => match.status))],
      valueComparisonStatuses: [...new Set(claimMatches.map((match) => match.valueComparison).filter(Boolean))],
      candidateLocated: locatedMatches.length > 0,
      valueMatched: locatedMatches.some((match) =>
        match.status === "value_match_unverified" &&
        ["equal", "equal_converted"].includes(match.valueComparison)
      ),
    };
  });

  const uncovered = claimCoverage.filter((item) => !item.candidateLocated);
  if (uncovered.length) {
    throw new Error("PAROL6 extraction-to-matching locator coverage incomplete: " +
      uncovered.map((item) => item.field).join(", "));
  }
  if (matchingReport.counts.noMatchingEvidence !== 0) {
    throw new Error("PAROL6 pipeline produced one or more claims without matching evidence.");
  }

  // Policy integration is intentionally conservative: located evidence is not
  // treated as factually verified until value/unit/qualifier checks are implemented
  // and independently validated for every atom.
  const payloadWordingConflict = atomization.atoms.some((atom) =>
    atom.specification === "payload_full_workspace" &&
    /wording discrepancy|requires human review/i.test(atom.qualifier)
  );
  const allClaimsLocated = claimCoverage.length === evidencePackage.extraction.claims.length &&
    claimCoverage.every((item) => item.candidateLocated);
  const evidenceChecks = {
    sourceIdentity: rightsDecision.status === "APPROVED" &&
      extractionReport.document.sourceId === evidencePackage.document.sourceId,
    documentIntegrity: expectedSha === extractedSha &&
      extractionReport.document.pageCount === evidencePackage.document.pageCount,
    provenance: Boolean(evidencePackage.document.sourceUrl && evidencePackage.document.revision &&
      evidencePackage.document.publishedDate && evidencePackage.document.sourceId),
    atomization: atomization.parentClaimCount === 21 && atomization.atomCount === atomization.atoms.length,
    locatorCoverage: allClaimsLocated && uncovered.length === 0,
    quoteValidation: allClaimsLocated && claimCoverage.every((item) => item.locatedComparisons > 0),
    valueUnitValidation: false,
    qualifierValidation: false,
    conflictDetected: payloadWordingConflict || (matchingReport.sourceConflicts?.length ?? 0) > 0,
  };
  const riskSignals = [
    ...(payloadWordingConflict ? ["SOURCE_CONFLICT", "AMBIGUOUS_QUALIFIER"] : []),
    ...((matchingReport.sourceConflicts?.length ?? 0) > 0 ? ["SOURCE_CONFLICT"] : []),
  ];
  const factualDecision = evaluateFactualVerification({
    checks: evidenceChecks,
    riskSignals,
    automationExhausted: false,
  });
  const rightsPublicationGate = evaluateRightsPublicationGate({
    source: canonicalSource,
    document: { id: evidencePackage.id, sourceId: evidencePackage.document.sourceId, url: evidencePackage.document.sourceUrl, sha256: expectedSha },
    factualDecision,
    assets: [{ assetId: "canonical-source-document-link", mode: "external_link", url: evidencePackage.document.sourceUrl }],
    now,
  });
  const policyDecision = evaluateEvidencePublicationPolicy({
    evidence: evidenceChecks,
    rightsDecision: {
      status: rightsDecision.status,
      permittedOperations: evidencePackage.rights?.operationScope ?? [],
    },
    riskSignals,
    automationExhausted: false,
    publicationReadiness: {
      metadataComplete: false,
      mediaRightsCleared: false,
      localeReady: false,
      safetyChecksPassed: false,
    },
  });
  const publicationReadiness = evaluatePublicationReadiness({
    pageId: "parol6-pilot",
    now,
    gates: {
      content: { status: "needs_verification", reasonCodes: ["PILOT_CONTENT_NOT_PUBLICATION_READY"] },
      facts: { status: payloadWordingConflict ? "quarantine" : "needs_verification",
        reasonCodes: [payloadWordingConflict ? "SOURCE_CONFLICT_REQUIRES_REVIEW" : "ATOM_VALUES_NOT_FULLY_VERIFIED"] },
      provenance: { status: evidenceChecks.provenance ? "passed" : "needs_verification",
        reasonCodes: evidenceChecks.provenance ? [] : ["PROVENANCE_INCOMPLETE"] },
      media_rights: { status: "quarantine", reasonCodes: ["PUBLIC_DISPLAY_RIGHTS_NOT_GRANTED"] },
      seo: { status: "needs_verification", reasonCodes: ["SEO_GATE_NOT_RUN"] },
      internal_links: { status: "needs_verification", reasonCodes: ["INTERNAL_LINK_GATE_NOT_RUN"] },
      external_sources: { status: "needs_verification", reasonCodes: ["EXTERNAL_SOURCE_GATE_NOT_RUN"] },
      security: { status: "needs_verification", reasonCodes: ["PUBLICATION_SECURITY_GATE_NOT_RUN"] },
      duplicates: { status: "needs_verification", reasonCodes: ["DUPLICATE_GATE_NOT_RUN"] },
      freshness: { status: "needs_verification", reasonCodes: ["FRESHNESS_GATE_NOT_RUN"] },
    },
  });
  const decisionAuditPayload = {
    policyVersion: policyDecision.policyVersion,
    packageId: evidencePackage.id,
    sourceId: evidencePackage.document.sourceId,
    documentSha256: expectedSha,
    evidenceChecks,
    riskSignals,
    rightsStatus: rightsDecision.status,
    rightsScope: evidencePackage.rights?.operationScope ?? [],
    factualStatus: policyDecision.factualStatus,
    publicationStatus: policyDecision.publicationStatus,
    readinessDecision: publicationReadiness.decision,
    catalogMutationAllowed: false,
  };
  const decisionAudit = {
    auditId: sha(JSON.stringify(decisionAuditPayload)),
    generatedAt: now,
    ...decisionAuditPayload,
  };

  return {
    pipelineVersion: "1.0.0",
    packageId: evidencePackage.id,
    sourceId: evidencePackage.document.sourceId,
    documentSha256: expectedSha,
    rightsDecision,
    atomization,
    atomEvidenceValidation: {
      scope: "All atoms; missing atom-level extraction candidates remain explicitly unresolved",
      checked: atomEvidenceValidation.length,
      locatedUnverified: atomEvidenceValidation.filter((item) => item.status === "located_unverified").length,
      rejected: atomEvidenceValidation.filter((item) => item.status === "rejected").length,
      unresolved: atomEvidenceValidation.filter((item) => item.status === "unresolved").length,
      details: atomEvidenceValidation,
    },
    extraction: {
      pages: extractionReport.counts.pages,
      candidates: extractionReport.counts.candidates,
      fields: extractionReport.counts.candidateFields,
    },
    coverage: {
      packageClaims: evidencePackage.extraction.claims.length,
      normalizedMatchingClaims: claims.length,
      candidateLocatedPackageClaims: claimCoverage.filter((item) => item.candidateLocated).length,
      valueMatchedPackageClaims: claimCoverage.filter((item) => item.valueMatched).length,
      reviewOnlyPackageClaims: claimCoverage.filter((item) => item.candidateLocated && !item.valueMatched).length,
      uncoveredPackageClaims: uncovered.length,
      details: claimCoverage,
    },
    matchingReport,
    reviewQueue,
    factualDecision,
    rightsPublicationGate,
    policyDecision,
    publicationReadiness,
    decisionAudit,
    policy: {
      pilotOnly: true,
      processingOnly: true,
      humanReviewRequired: policyDecision.reviewRequired,
      factualStatus: factualDecision.status,
      publicationStatus: policyDecision.publicationStatus,
      automaticApproval: false,
      automaticPublication: false,
      catalogMutationAllowed: false,
      catalogMutated: false,
    },
  };
}
