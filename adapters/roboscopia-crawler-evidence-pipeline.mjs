// Orchestrates completed crawler pages through robots, rights, extraction, proposal and review gates.
// This is an in-memory, read-only pipeline; it does not persist or publish records.
import { prepareCrawlerEvidenceIntake } from "./crawler-source-intake.mjs";
import { createCrawlerEvidencePackageProposals } from "./crawler-evidence-package-proposals.mjs";
import { buildCrawlerEvidenceProposalReviewQueue } from "./crawler-evidence-proposal-review-queue.mjs";
import { classifyProductTaxonomy } from "../scripts/product-taxonomy-classifier.mjs";

function validTimestamp(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export async function processRoboscopiaCrawlerResults({
  jobId,
  providerId,
  records,
  sourceRegistry,
  documentByUrl = {},
  authorizeRobots,
  generatedAt = new Date().toISOString(),
} = {}) {
  if (typeof jobId !== "string" || !jobId || typeof providerId !== "string" || !providerId ||
      !Array.isArray(records) || records.length > 20 ||
      typeof authorizeRobots !== "function" || !validTimestamp(generatedAt)) {
    throw new TypeError("INVALID_ROBOSCOPIA_CRAWLER_PIPELINE_INPUT");
  }

  const authorizedRecords = await Promise.all(records.map(async record => {
    let authorization = null;
    try {
      authorization = await authorizeRobots({ url: record?.url, jobId, providerId });
    } catch {
      authorization = null;
    }
    const allowed = authorization?.allowed === true &&
      authorization.url === record?.url &&
      validTimestamp(authorization.checkedAt) &&
      validTimestamp(authorization.expiresAt) &&
      Date.parse(authorization.checkedAt) <= Date.parse(generatedAt) &&
      Date.parse(generatedAt) < Date.parse(authorization.expiresAt);
    return {
      ...record,
      robotsAllowed: allowed,
      robotsCheckedAt: validTimestamp(authorization?.checkedAt) ? authorization.checkedAt : null,
      robotsExpiresAt: validTimestamp(authorization?.expiresAt) ? authorization.expiresAt : null,
    };
  }));

  const intakeReport = prepareCrawlerEvidenceIntake({
    jobId, providerId, records: authorizedRecords, sourceRegistry, documentByUrl, now: generatedAt,
  });
  // Classification enriches candidate metadata only; it never changes rights or publication decisions.
  const recordsByCandidateId = new Map(records.map((record, index) => [`${jobId}:${index}`, record]));
  for (const candidate of intakeReport.candidates) {
    const record = recordsByCandidateId.get(candidate.candidateId) ?? {};
    candidate.productTaxonomy = classifyProductTaxonomy({
      title: record.title ?? candidate.sourceProposal?.title ?? "",
      description: record.description ?? "",
      manufacturer: record.manufacturer ?? "",
      model: record.model ?? candidate.document?.modelName ?? "",
      suppliedCategory: record.category ?? record.suppliedCategory ?? "",
    });
  }

  const proposalReport = createCrawlerEvidencePackageProposals({
    intakeReport, sourceRegistry, generatedAt,
  });
  const reviewQueue = buildCrawlerEvidenceProposalReviewQueue({
    intakeReport, proposalReport, generatedAt,
  });

  return {
    pipelineVersion: "1.0.0",
    status: "completed",
    jobId,
    providerId,
    generatedAt,
    counts: {
      pagesReceived: records.length,
      pagesRobotsCleared: authorizedRecords.filter(record => record.robotsAllowed).length,
      pagesQuarantined: intakeReport.counts.quarantined,
      extractedCandidates: intakeReport.counts.extractedCandidates,
      evidenceProposals: proposalReport.proposals.length,
      reviewItemsOpen: reviewQueue.counts.open,
      taxonomyClassified: intakeReport.candidates.filter(item => item.productTaxonomy?.status === "classified").length,
      taxonomyReviewRequired: intakeReport.candidates.filter(item => item.productTaxonomy?.status === "review_required").length,
    },
    intakeReport,
    proposalReport,
    reviewQueue,
    policy: {
      robotsCheckedPerPage: true,
      canonicalRightsEngineUsed: true,
      sourceRegistryMutated: false,
      canonicalEvidencePackagesMutated: false,
      factualVerificationPerformed: false,
      taxonomyClassificationPerformed: true,
      taxonomyCanApprovePublication: false,
      automaticApproval: false,
      publicationEligible: false,
      catalogMutationAllowed: false,
      persistencePerformed: false,
    },
  };
}
