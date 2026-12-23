import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { evaluateEvidencePackageRights } from "./evidence-package-rights-adapter.mjs";
import { bindAcquisitionToExtraction } from "./evidence-acquisition-extraction-adapter.mjs";
import { buildEvidenceMatchingReport } from "./evidence-matching-review-engine.mjs";
import { buildEvidenceMatchingReviewQueue } from "./evidence-matching-review-queue.mjs";

const sha = value => createHash("sha256").update(value).digest("hex").slice(0, 24);
const pagesFromLocator = locator => {
  const pages = new Set();
  for (const match of String(locator ?? "").matchAll(/pp?\.\s*(\d+)(?:\s*[–—-]\s*(\d+))?/gi)) {
    const start = Number(match[1]), end = Number(match[2] ?? match[1]);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end - start > 20) continue;
    for (let page = start; page <= end; page++) pages.add(page);
  }
  return pages;
};
function requirePackage(pkg) {
  if (!pkg?.document || !Array.isArray(pkg.extraction?.claims) || !pkg.document.sha256 ||
      !pkg.document.sourceId || !pkg.document.sourceUrl) throw new TypeError("PAROL6_EVIDENCE_PACKAGE_INVALID");
}
function requireCanonicalSource(pkg, db, canonicalSource) {
  if (!Array.isArray(db?.sources)) throw new TypeError("PAROL6_CANONICAL_SOURCE_REGISTRY_REQUIRED");
  const matches = db.sources.filter(item => item?.id === pkg.document.sourceId);
  if (matches.length !== 1) throw new Error("PAROL6_CANONICAL_SOURCE_NOT_UNIQUE");
  if (canonicalSource && !isDeepStrictEqual(canonicalSource, matches[0])) {
    throw new Error("PAROL6_CALLER_SOURCE_DIFFERS_FROM_CANONICAL_REGISTRY");
  }
  return matches[0];
}
function validateExtraction({ evidencePackage, extractionReport, acquisitionReport }) {
  if (!extractionReport?.document || !Array.isArray(extractionReport.candidates) || !acquisitionReport) {
    throw new TypeError("PAROL6_EXTRACTION_AND_ACQUISITION_REQUIRED");
  }
  const expectedSha = evidencePackage.document.sha256.toLowerCase();
  for (const candidate of extractionReport.candidates) {
    if (candidate.documentSha256?.toLowerCase() !== expectedSha ||
        candidate.sourceId !== evidencePackage.document.sourceId || candidate.modelId !== "parol6" ||
        !candidate.evidenceLocator || !Number.isInteger(candidate.evidenceLocator.page)) {
      throw new Error("PAROL6_EXTRACTION_CANDIDATE_IDENTITY_INVALID");
    }
  }
  const binding = bindAcquisitionToExtraction({ acquisitionReport, extractionReport });
  if (binding.status !== "bound_for_review") {
    throw new Error("PAROL6_ACQUISITION_BINDING_FAILED:" + binding.reasonCodes.join(","));
  }
  if (binding.sourceId !== evidencePackage.document.sourceId || binding.documentId !== evidencePackage.id ||
      binding.documentSha256 !== expectedSha ||
      acquisitionReport.localDocument?.sourceCaptureMethod !== evidencePackage.document.sourceCaptureMethod ||
      acquisitionReport.localDocument?.sourceCaptureTimestamp !== evidencePackage.document.sourceCaptureTimestamp ||
      acquisitionReport.localDocument?.sourceCaptureTimestampStatus !== evidencePackage.document.sourceCaptureTimestampStatus) {
    throw new Error("PAROL6_ACQUISITION_PROVENANCE_MISMATCH");
  }
  if (extractionReport.document.sha256?.toLowerCase() !== expectedSha ||
      extractionReport.document.sourceId !== evidencePackage.document.sourceId ||
      extractionReport.document.sourceUrl !== evidencePackage.document.sourceUrl ||
      extractionReport.document.pageCount !== evidencePackage.document.pageCount) {
    throw new Error("PAROL6_EXTRACTION_DOCUMENT_IDENTITY_MISMATCH");
  }
  return binding;
}
function toMatchingClaims(pkg) {
  const claims = [];
  for (const [index, item] of pkg.extraction.claims.entries()) {
    const base = { modelId:"parol6", model:"PAROL6", value:item.value, unit:"",
      configurationId:null, sourceId:pkg.document.sourceId, sourceUrl:pkg.document.sourceUrl };
    const split = item.field === "Speed limits"
      ? [{specification:"joint_speed_limits",value:item.value},{specification:"tool_speed_limits",value:item.value}]
      : [{specification:item.field,value:item.value}];
    for (const [part,spec] of split.entries()) claims.push({
      claimId:sha([pkg.id,index,item.field,part].join("|")), ...base,
      specification:spec.specification,value:spec.value,packageClaimIndex:index,
      packageField:item.field,packageLocator:item.locator,packageQualifier:item.qualifier??null,
    });
  }
  return claims;
}

/** Stage 1: validate document/source identity against the canonical registry. */
export function runParol6ResearchStage({ evidencePackage, db, canonicalSource, now = new Date().toISOString() } = {}) {
  requirePackage(evidencePackage);
  const source = requireCanonicalSource(evidencePackage, db, canonicalSource);
  // PROCESS must be authorized before any extraction work begins. The later
  // Rights stage repeats this check to detect revocation or expiry mid-run.
  const processDecision = evaluateEvidencePackageRights({
    evidencePackage, canonicalSource:source, operation:"PROCESS", now,
  });
  if (processDecision.status !== "APPROVED") {
    return { status:"quarantine", reasonCode:"PROCESS_RIGHTS_NOT_APPROVED",
      artifact:{stage:"research",packageId:evidencePackage.id,sourceId:source.id,processDecision} };
  }
  return { status:"passed", artifact:{
    stage:"research", packageId:evidencePackage.id, sourceId:evidencePackage.document.sourceId,
    sourceUrl:evidencePackage.document.sourceUrl, documentSha256:evidencePackage.document.sha256.toLowerCase(),
    revision:evidencePackage.document.revision, applicability:evidencePackage.document.applicability,
    sourceRecordId:source.id, researchStatus:"identity_and_registry_match",
    processAuthorization:{operation:"PROCESS",status:processDecision.status,reasonCodes:processDecision.reasonCodes},
  }};
}

/** Stage 2: bind the already-produced local extraction to the registered document and receipt. */
export function runParol6ExtractionStage({ evidencePackage, researchArtifact, extractionReport, acquisitionReport } = {}) {
  requirePackage(evidencePackage);
  if (researchArtifact?.stage !== "research" || researchArtifact.packageId !== evidencePackage.id ||
      researchArtifact.documentSha256 !== evidencePackage.document.sha256?.toLowerCase() ||
      researchArtifact.processAuthorization?.operation !== "PROCESS" ||
      researchArtifact.processAuthorization?.status !== "APPROVED") {
    throw new Error("PAROL6_PROCESS_AUTHORIZATION_REQUIRED_BEFORE_EXTRACTION");
  }
  const binding = validateExtraction({ evidencePackage, extractionReport, acquisitionReport });
  return { status:"passed", artifact:{
    stage:"extraction", packageId:evidencePackage.id, sourceId:evidencePackage.document.sourceId,
    documentSha256:evidencePackage.document.sha256.toLowerCase(),
    extractionReport, acquisitionReport, acquisitionBinding:{
      status:binding.status, boundCandidates:binding.candidateCounts.boundForReview,
      quarantinedCandidates:binding.candidateCounts.quarantined,
    },
  }};
}

/** Stage 3: compare extracted evidence to registered claims and enforce locator coverage. */
export function runParol6EvidenceStage({ evidencePackage, db, extractionArtifact, now = new Date().toISOString() } = {}) {
  requirePackage(evidencePackage);
  if (!extractionArtifact || extractionArtifact.stage !== "extraction" ||
      extractionArtifact.packageId !== evidencePackage.id ||
      extractionArtifact.documentSha256 !== evidencePackage.document.sha256?.toLowerCase()) {
    throw new Error("PAROL6_EXTRACTION_ARTIFACT_MISMATCH");
  }
  const extractionReport = extractionArtifact.extractionReport;
  const claims = toMatchingClaims(evidencePackage);
  const matchingReport = buildEvidenceMatchingReport(db, { claims }, [extractionReport], [], Date.parse(now));
  const claimCoverage = evidencePackage.extraction.claims.map((claim,index) => {
    const claimMatches = matchingReport.matches.filter(match => match.catalog?.modelId === "parol6" &&
      match.claimId && claims.some(item => item.claimId === match.claimId && item.packageClaimIndex === index));
    const allowedPages = pagesFromLocator(claim.locator);
    const located = claimMatches.filter(match => match.evidence?.documentSha256?.toLowerCase() === extractionArtifact.documentSha256 &&
      Number.isInteger(match.evidence?.evidenceLocator?.page) && allowedPages.has(match.evidence.evidenceLocator.page));
    return { packageClaimIndex:index, field:claim.field, locator:claim.locator,
      candidateComparisons:claimMatches.length, locatedComparisons:located.length, covered:located.length>0 };
  });
  const uncovered = claimCoverage.filter(item => !item.covered);
  if (uncovered.length) throw new Error("PAROL6_LOCATOR_COVERAGE_INCOMPLETE:" + uncovered.map(item=>item.field).join(","));
  if (matchingReport.counts.noMatchingEvidence !== 0) throw new Error("PAROL6_MATCHING_EVIDENCE_INCOMPLETE");
  return { status:"passed", artifact:{
    stage:"evidence", packageId:evidencePackage.id, sourceId:evidencePackage.document.sourceId,
    documentSha256:extractionArtifact.documentSha256, matchingReport,
    coverage:{packageClaims:evidencePackage.extraction.claims.length,normalizedMatchingClaims:claims.length,
      coveredPackageClaims:claimCoverage.length-uncovered.length,uncoveredPackageClaims:uncovered.length,details:claimCoverage},
  }};
}

/** Stage 4: independently evaluate the narrowly scoped PROCESS permission. */
export function runParol6RightsStage({ evidencePackage, db, canonicalSource, evidenceArtifact, now = new Date().toISOString() } = {}) {
  requirePackage(evidencePackage);
  const source = requireCanonicalSource(evidencePackage, db, canonicalSource);
  if (evidenceArtifact?.stage !== "evidence" || evidenceArtifact.packageId !== evidencePackage.id ||
      evidenceArtifact.documentSha256 !== evidencePackage.document.sha256?.toLowerCase()) {
    throw new Error("PAROL6_EVIDENCE_ARTIFACT_MISMATCH");
  }
  const rightsDecision = evaluateEvidencePackageRights({ evidencePackage, canonicalSource:source, operation:"PROCESS", now });
  if (rightsDecision.status !== "APPROVED") {
    return { status:"quarantine", reasonCode:"PROCESS_RIGHTS_NOT_APPROVED",
      artifact:{stage:"rights",packageId:evidencePackage.id,rightsDecision}};
  }
  return { status:"passed", artifact:{stage:"rights",packageId:evidencePackage.id,
    sourceId:source.id,operation:"PROCESS",rightsDecision,
    permissions:{download:false,automatedAccess:false,publicDisplay:false,redistribution:false}} };
}

/** Stage 5: prepare a read-only human review queue; never approves claims or mutates catalog. */
export function runParol6ReviewStage({ evidencePackage, evidenceArtifact, rightsArtifact } = {}) {
  if (evidenceArtifact?.stage !== "evidence" || rightsArtifact?.stage !== "rights" ||
      evidenceArtifact.packageId !== evidencePackage?.id || rightsArtifact.packageId !== evidencePackage?.id) {
    throw new Error("PAROL6_REVIEW_INPUT_ARTIFACT_MISMATCH");
  }
  if (rightsArtifact.rightsDecision?.status !== "APPROVED") {
    return { status:"quarantine", reasonCode:"RIGHTS_NOT_CLEARED",
      artifact:{stage:"review",packageId:evidencePackage.id,reviewStatus:"held_for_rights"} };
  }
  const reviewQueue = buildEvidenceMatchingReviewQueue(evidenceArtifact.matchingReport);
  return { status:"passed", artifact:{stage:"review",packageId:evidencePackage.id,reviewQueue,
    policy:{humanReviewRequired:true,automaticApproval:false,automaticPublication:false,catalogMutation:false}} };
}

/** Compatibility orchestrator preserving the existing read-only report API. */
export function runParol6EvidencePipeline({ evidencePackage, canonicalSource, db, extractionReport, acquisitionReport, now = new Date().toISOString() } = {}) {
  const research = runParol6ResearchStage({ evidencePackage, db, canonicalSource, now });
  if (research.status !== "passed") {
    throw new Error("PAROL6 processing blocked before extraction by Rights Decision Engine: " +
      research.artifact.processDecision.reasonCodes.join(", "));
  }
  const extraction = runParol6ExtractionStage({
    evidencePackage, researchArtifact:research.artifact, extractionReport, acquisitionReport,
  });
  const evidence = runParol6EvidenceStage({ evidencePackage, db, extractionArtifact:extraction.artifact, now });
  const rights = runParol6RightsStage({ evidencePackage, db, canonicalSource, evidenceArtifact:evidence.artifact, now });
  if (rights.status !== "passed") throw new Error("PAROL6 processing blocked by Rights Decision Engine: " + rights.artifact.rightsDecision.reasonCodes.join(", "));
  const review = runParol6ReviewStage({ evidencePackage, evidenceArtifact:evidence.artifact, rightsArtifact:rights.artifact });
  return {
    pipelineVersion:"2.0.0", packageId:evidencePackage.id, sourceId:evidencePackage.document.sourceId,
    documentSha256:evidencePackage.document.sha256.toLowerCase(), rightsDecision:rights.artifact.rightsDecision,
    acquisitionBinding:extraction.artifact.acquisitionBinding,
    extraction:{pages:extractionReport.counts.pages,candidates:extractionReport.counts.candidates,fields:extractionReport.counts.candidateFields},
    coverage:evidence.artifact.coverage, matchingReport:evidence.artifact.matchingReport, reviewQueue:review.artifact.reviewQueue,
    stageArtifacts:{research:research.artifact,extraction:extraction.artifact,evidence:evidence.artifact,rights:rights.artifact,review:review.artifact},
    policy:{pilotOnly:true,processingOnly:true,humanReviewRequired:true,automaticApproval:false,
      automaticPublication:false,catalogMutationAllowed:false,catalogMutated:false},
  };
}
