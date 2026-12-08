// Builds a separate, non-persistent human-review queue for crawler evidence proposals.
export function buildCrawlerEvidenceProposalReviewQueue({
  intakeReport,
  proposalReport,
  generatedAt = new Date().toISOString(),
} = {}) {
  if (!Array.isArray(intakeReport?.candidates) ||
      !Array.isArray(proposalReport?.proposals) ||
      proposalReport.policy?.catalogMutationAllowed !== false ||
      proposalReport.policy?.automaticApproval !== false ||
      !Number.isFinite(Date.parse(generatedAt))) {
    throw new TypeError("INVALID_CRAWLER_EVIDENCE_REVIEW_INPUT");
  }

  const proposalsByIntake = new Map();
  for (const proposal of proposalReport.proposals) {
    if (typeof proposal.intakeCandidateId !== "string") continue;
    if (!proposalsByIntake.has(proposal.intakeCandidateId)) proposalsByIntake.set(proposal.intakeCandidateId, []);
    proposalsByIntake.get(proposal.intakeCandidateId).push(proposal);
  }

  const items = [];
  for (const intake of intakeReport.candidates) {
    const linked = proposalsByIntake.get(intake.candidateId) ?? [];
    if (linked.length) {
      for (const proposal of linked) {
        items.push({
          id: proposal.proposalId,
          intakeCandidateId: intake.candidateId,
          type: "evidence_proposal",
          status: "open",
          priority: "high",
          source: proposal.source,
          document: proposal.document,
          subject: proposal.subject,
          productTaxonomy: intake.productTaxonomy ?? null,
          claimCandidate: proposal.claimCandidate,
          reviewRequired: true,
          humanReview: null,
          catalogMutationAllowed: false,
        });
      }
    } else {
      items.push({
        id: intake.candidateId,
        intakeCandidateId: intake.candidateId,
        type: "blocked_intake_candidate",
        status: "open",
        priority: "high",
        source: {
          sourceId: intake.sourceProposal?.sourceId ?? null,
          url: intake.sourceProposal?.url ?? null,
          reviewStatus: intake.sourceProposal?.reviewStatus ?? "pending",
        },
        document: {
          sha256: intake.document?.sha256 ?? null,
          captureRepresentation: intake.document?.captureRepresentation ?? null,
        },
        productTaxonomy: intake.productTaxonomy ?? null,
        blockerCodes: intake.rightsDecision?.reasonCodes?.length
          ? intake.rightsDecision.reasonCodes
          : [intake.evidenceEngine?.status === "no_candidates_found" ? "NO_TECHNICAL_CANDIDATES_FOUND" : "PROPOSAL_NOT_CREATED"],
        reviewRequired: true,
        humanReview: null,
        catalogMutationAllowed: false,
      });
    }
  }

  const counts = {
    total: items.length,
    open: items.filter(item => item.status === "open").length,
    proposalItems: items.filter(item => item.type === "evidence_proposal").length,
    blockedItems: items.filter(item => item.type === "blocked_intake_candidate").length,
    highPriority: items.filter(item => item.priority === "high").length,
  };
  return {
    queueVersion: "1.0.0",
    generatedAt,
    counts,
    items,
    policy: {
      sourceIntakeReadOnly: true,
      proposalReportReadOnly: true,
      humanReviewRequired: true,
      automaticApproval: false,
      canonicalEvidencePackagesMutated: false,
      sourceRegistryMutated: false,
      catalogMutationAllowed: false,
      persistencePerformed: false,
    },
  };
}
