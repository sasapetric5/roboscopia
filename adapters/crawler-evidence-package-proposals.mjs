// Converts rights-cleared crawler extraction results into non-canonical evidence proposals.
// These records are deliberately NOT Automated Evidence Packages and cannot be published.
const SHA256 = /^[a-f0-9]{64}$/i;

function reject(code) {
  return { accepted: false, code, proposals: [], catalogMutationAllowed: false };
}

export function createCrawlerEvidencePackageProposals({
  intakeReport,
  sourceRegistry,
  generatedAt = new Date().toISOString(),
} = {}) {
  if (!intakeReport || !Array.isArray(intakeReport.candidates) ||
      !Array.isArray(sourceRegistry?.sources) ||
      !Number.isFinite(Date.parse(generatedAt))) {
    return reject("INVALID_INTAKE_OR_SOURCE_REGISTRY");
  }

  const proposals = [];
  for (const item of intakeReport.candidates) {
    const sourceId = item?.sourceProposal?.sourceId;
    const sourceMatches = sourceRegistry.sources.filter(source => source.id === sourceId);
    const source = sourceMatches.length === 1 ? sourceMatches[0] : null;
    const extraction = item?.extractionReport;
    const documentHash = item?.document?.sha256;

    // Restricted rights may carry conditions; only an unconditional APPROVED PROCESS
    // decision is eligible for this extraction-to-proposal bridge.
    if (!source || item?.rightsDecision?.status !== "APPROVED" ||
        item?.rightsDecision?.operation !== "PROCESS" ||
        item?.rightsDecision?.catalogMutationAllowed !== false ||
        item?.rightsDecision?.documentSha256 !== documentHash ||
        item?.rightsDecision?.documentId !== item?.document?.documentId ||
        item?.rightsDecision?.documentUrl !== item?.sourceProposal?.url ||
        item?.robotsAuthorization?.allowed !== true ||
        !SHA256.test(documentHash ?? "") ||
        !extraction || extraction.document?.sha256 !== documentHash ||
        extraction.document?.sourceId !== sourceId ||
        !Array.isArray(extraction.candidates)) continue;

    for (const candidate of extraction.candidates) {
      const locator = candidate?.evidenceLocator;
      if (!candidate?.candidateId || !candidate?.evidenceQuote ||
          !Number.isInteger(locator?.page) || locator.page < 1 ||
          !Number.isInteger(locator?.line) || locator.line < 1 ||
          candidate.documentSha256 !== documentHash ||
          candidate.sourceId !== sourceId ||
          candidate.sourceUrl !== item.sourceProposal.url) continue;

      proposals.push({
        proposalId: `${item.jobId}:${candidate.candidateId}`,
        intakeCandidateId: item.candidateId,
        jobId: item.jobId,
        providerId: item.providerId,
        source: {
          sourceId,
          url: item.sourceProposal.url,
          authority: source.authorityTier,
          rightsDecisionId: item.rightsDecision.decisionId ?? null,
          processingStatus: "approved_for_processing",
          rightsDecisionEvidenceSha256: item.rightsDecision.evidence?.evidenceSha256 ?? null,
        },
        document: {
          documentId: item.document.documentId ?? null,
          sha256: documentHash,
          captureRepresentation: item.document.captureRepresentation,
          name: extraction.document.name ?? item.sourceProposal.title ?? null,
          revision: extraction.document.revision ?? null,
          documentDate: extraction.document.documentDate ?? null,
          capturedAt: item.capturedAt,
          contentType: extraction.document.contentType ?? "text/markdown",
        },
        subject: {
          modelId: candidate.modelId ?? null,
          modelName: candidate.modelName ?? null,
          manufacturerId: candidate.manufacturerId ?? null,
          modelMentionStatus: candidate.modelMentionStatus ?? "not_checked",
          configurationId: candidate.configurationId ?? null,
          configurationMentionStatus: candidate.configurationMentionStatus ?? "not_checked",
        },
        claimCandidate: {
          candidateId: candidate.candidateId,
          field: candidate.field,
          fieldLabel: candidate.fieldLabel,
          value: candidate.extractedValue,
          unit: candidate.unit ?? "",
          qualifier: candidate.valueQualifier === true,
          exactMatch: candidate.exactMatch ?? null,
          quote: candidate.evidenceQuote,
          locator: {
            type: "text_line",
            page: locator.page,
            line: locator.line,
            section: locator.section ?? null,
          },
          extractionMethod: candidate.extractionMethod,
          parser: {
            name: "roboscopia-technical-evidence-extraction-engine",
            version: extraction.extractionVersion ?? "unknown",
          },
        },
        review: {
          status: "proposal_only",
          factualVerification: "not_performed",
          sourceIdentityVerified: false,
          modelApplicabilityVerified: false,
          automaticApproval: false,
        },
        publication: {
          status: "blocked",
          publicationEligible: false,
          catalogMutationAllowed: false,
        },
      });
    }
  }

  return {
    accepted: true,
    schemaVersion: "1.0.0",
    proposalType: "crawler_evidence_package_proposal",
    generatedAt,
    counts: {
      intakeCandidates: intakeReport.candidates.length,
      proposals: proposals.length,
      skippedOrQuarantined: intakeReport.candidates.filter(item =>
        !proposals.some(proposal => proposal.intakeCandidateId === item.candidateId)).length,
    },
    proposals,
    policy: {
      canonicalEvidencePackagesMutated: false,
      sourceRegistryMutated: false,
      factualVerificationPerformed: false,
      automaticApproval: false,
      publicationEligible: false,
      catalogMutationAllowed: false,
    },
  };
}
