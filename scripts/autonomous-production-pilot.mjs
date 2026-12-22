import { createHash } from "node:crypto";
import { buildAutonomousProductionBatch } from "./autonomous-production-batch.mjs";
import { buildContradictionRegister } from "./contradiction-register.mjs";
import { buildAutonomousPublicationGates } from "./autonomous-publication-gate-adapter.mjs";
import { evaluatePublicationReadiness } from "./publication-readiness-engine.mjs";
import { evaluateEvidencePackageRightsMatrix } from "./evidence-package-rights-adapter.mjs";
import { bindAcquisitionToExtraction } from "./evidence-acquisition-extraction-adapter.mjs";

const REQUIRED_GATES = [
  "content", "facts", "provenance", "publication_rights", "media_rights",
  "seo", "internal_links", "external_sources", "security", "duplicates", "freshness"
];

function pendingGates(reason) {
  return Object.fromEntries(REQUIRED_GATES.map(name => [name, {
    status: "needs_verification",
    reasonCodes: [reason],
    details: "The dry-run evaluator did not receive a complete, valid upstream report."
  }]));
}

function evaluateScopedPublicationRights({ report, evidencePackage, candidateRecord, now }) {
  if (!evidencePackage) return null;
  if (!report) return {
    status: "needs_verification",
    reasonCodes: ["SCOPED_PROCESSING_DOES_NOT_GRANT_PUBLICATION"],
    details: "A PROCESS-only evidence package cannot satisfy PUBLIC_DISPLAY. A separate document-bound publication rights review is required."
  };

  const document = evidencePackage.document ?? {};
  const license = evidencePackage.rights?.licenseEvidence ?? {};
  const decision = report.decision ?? {};
  const decisionEvidence = decision.evidence ?? {};
  const reviewedAt = report.reviewedAt;
  const valid = report.reviewStatus === "verified" &&
    report.operation === "PUBLIC_DISPLAY" &&
    report.sourceId === document.sourceId &&
    report.documentId === evidencePackage.id &&
    typeof report.documentSha256 === "string" &&
    /^[a-f0-9]{64}$/i.test(report.documentSha256) &&
    report.documentSha256.toLowerCase() === String(document.sha256 ?? "").toLowerCase() &&
    candidateRecord?.sourceId === document.sourceId &&
    typeof candidateRecord?.documentSha256 === "string" &&
    candidateRecord.documentSha256.toLowerCase() === String(document.sha256 ?? "").toLowerCase() &&
    typeof report.reviewedBy === "string" && report.reviewedBy.trim().length > 0 &&
    typeof reviewedAt === "string" && Number.isFinite(Date.parse(reviewedAt)) &&
    Date.parse(reviewedAt) <= Date.parse(now) &&
    typeof report.evidenceLocator === "string" && report.evidenceLocator.trim().length > 0 &&
    decision.status === "APPROVED" &&
    decision.operation === "PUBLIC_DISPLAY" &&
    decisionEvidence.sourceId === document.sourceId &&
    decisionEvidence.documentId === evidencePackage.id &&
    decisionEvidence.licenseId === license.licenseId &&
    typeof decisionEvidence.evidenceSha256 === "string" &&
    decisionEvidence.evidenceSha256.toLowerCase() === String(license.sha256 ?? "").toLowerCase();

  if (!valid) return {
    status: "quarantine",
    reasonCodes: ["PUBLICATION_RIGHTS_REPORT_IDENTITY_OR_DECISION_INVALID"],
    details: "The PUBLIC_DISPLAY decision must be approved, independently reviewed, and bound to the exact source, document, SHA-256 and license evidence."
  };
  return {
    status: "passed",
    reasonCodes: [],
    details: "A separately reviewed PUBLIC_DISPLAY decision is bound to the exact evidence package document and license evidence."
  };
}

/**
 * Evaluate a fixed manifest against Roboscopia's existing publication gates.
 * This composes existing engines but deliberately never calls the publisher,
 * writes registries, downloads documents, or changes catalog state.
 *
 * Each input candidate may carry candidateRecord, sourceVerificationReport,
 * matchingReport, rightsDecisions, mediaOperationDecisions and qualityGates.
 */
export function evaluateAutonomousProductionPilot({
  candidates,
  expectedCount = 100,
  generatedAt = "1970-01-01T00:00:00.000Z",
  policyVersion = "1.0.0"
} = {}) {
  const batch = buildAutonomousProductionBatch({ candidates, expectedCount, generatedAt });
  if (typeof policyVersion !== "string" || !policyVersion.trim()) {
    throw new TypeError("POLICY_VERSION_REQUIRED");
  }

  const inputById = new Map(candidates.map(item => [String(item.id ?? item.proposalId).trim(), item]));
  const results = batch.candidates.map(batchItem => {
    if (batchItem.status === "duplicate") {
      return {
        candidateId: batchItem.id,
        status: "duplicate",
        canonicalCandidateId: batchItem.canonicalCandidateId,
        reasonCodes: ["DUPLICATE_CANDIDATE_LINKED"],
        readiness: null,
        contradictionRegister: null,
        publicationActionPerformed: false
      };
    }
    if (batchItem.status === "quarantined") {
      return {
        candidateId: batchItem.id,
        status: "quarantined",
        canonicalCandidateId: batchItem.canonicalCandidateId,
        reasonCodes: batchItem.reasonCodes,
        readiness: null,
        contradictionRegister: null,
        publicationActionPerformed: false
      };
    }

    const input = inputById.get(batchItem.id);
    const record = input?.candidateRecord;
    let gates;
    let contradictionRegister = null;
    let rightsAssessment = null;
    let publicationRightsAssessment = null;
    let acquisitionBinding = null;
    let upstreamError = null;

    try {
      if (!record || record.id !== batchItem.id ||
          !Array.isArray(record.claims) || !Array.isArray(record.mediaAssets)) {
        throw new TypeError("CANDIDATE_RECORD_INVALID");
      }
      if (input.acquisitionReport || input.extractionReport) {
        acquisitionBinding = bindAcquisitionToExtraction({
          acquisitionReport: input.acquisitionReport,
          extractionReport: input.extractionReport
        });
      }
      if (input.evidencePackage || input.canonicalSource) {
        const matrix = evaluateEvidencePackageRightsMatrix({
          evidencePackage: input.evidencePackage,
          canonicalSource: input.canonicalSource,
          now: generatedAt
        });
        const packageDocument = input.evidencePackage?.document ?? {};
        const candidateBindingMatches =
          typeof record.sourceId === "string" &&
          record.sourceId === packageDocument.sourceId &&
          typeof record.documentSha256 === "string" &&
          /^[a-f0-9]{64}$/i.test(record.documentSha256) &&
          record.documentSha256.toLowerCase() === String(packageDocument.sha256 ?? "").toLowerCase();
        rightsAssessment = {
          ...matrix,
          candidateBinding: {
            status: candidateBindingMatches ? "matched" : "mismatch",
            reasonCodes: candidateBindingMatches ? [] : ["CANDIDATE_DOCUMENT_BINDING_MISMATCH"]
          }
        };
      }
      const reports = {
        sourceVerificationReport: input.sourceVerificationReport,
        matchingReport: input.matchingReport,
        rightsDecisions: input.rightsDecisions ?? [],
        mediaOperationDecisions: input.mediaOperationDecisions ?? [],
        qualityGates: input.qualityGates ?? {}
      };
      gates = buildAutonomousPublicationGates({
        candidate: record,
        ...reports
      });
      if (input.evidencePackage) {
        publicationRightsAssessment = evaluateScopedPublicationRights({
          report: input.publicationRightsReport,
          evidencePackage: input.evidencePackage,
          candidateRecord: record,
          now: generatedAt
        });
        gates.gates.publication_rights = publicationRightsAssessment;
      }
      contradictionRegister = buildContradictionRegister({
        claims: record.claims,
        generatedAt
      });
      if (acquisitionBinding?.status === "quarantined") {
        for (const gateName of ["facts", "provenance"]) {
          gates.gates[gateName] = {
            status: "needs_verification",
            reasonCodes: ["ACQUISITION_EXTRACTION_BINDING_QUARANTINED"],
            details: "Acquisition receipt and extraction provenance did not bind exactly."
          };
        }
      }
      if (contradictionRegister.groups.length > 0 && gates.gates.facts.status === "passed") {
        gates.gates.facts = {
          status: "needs_verification",
          reasonCodes: ["TECHNICAL_CONTRADICTION_REQUIRES_RESOLUTION"],
          details: "At least one claim conflict or scope ambiguity remains unresolved."
        };
      }
    } catch (error) {
      upstreamError = error instanceof Error ? error.message : String(error);
      gates = { gates: pendingGates("UPSTREAM_REPORT_INVALID") };
    }

    const readiness = evaluatePublicationReadiness({
      // External candidate IDs may contain DOI separators (":" and "/").
      // Derive a stable, URL-safe page identity without changing candidate identity.
      pageId: `pilot-${createHash("sha256").update(batchItem.id).digest("hex").slice(0, 32)}`,
      gates: gates.gates,
      now: generatedAt,
      policyVersion
    });
    const status = readiness.decision === "publish" ? "ready_dry_run"
      : readiness.decision === "needs_verification" ? "needs_verification"
      : "quarantined";
    return {
      candidateId: batchItem.id,
      status,
      reasonCodes: upstreamError ? ["UPSTREAM_REPORT_INVALID"] : readiness.reasonCodes,
      ...(upstreamError ? { upstreamError } : {}),
      readiness,
      contradictionRegister,
      rightsAssessment,
      publicationRightsAssessment,
      acquisitionBinding,
      processingEligible: acquisitionBinding?.status === "bound_for_review" && rightsAssessment?.candidateBinding?.status === "matched" && rightsAssessment.decisions.some(item => item.operation === "PROCESS" && item.status === "APPROVED"),
      publicationActionPerformed: false
    };
  });

  const count = status => results.filter(item => item.status === status).length;
  const summary = {
    expected: expectedCount,
    received: candidates.length,
    reconciled: results.length,
    uniqueCandidates: batch.summary.unique,
    duplicates: count("duplicate"),
    inputQuarantined: batch.summary.quarantined,
    readyDryRun: count("ready_dry_run"),
    needsVerification: count("needs_verification"),
    quarantinedAfterEvaluation: results.filter((item, index) =>
      item.status === "quarantined" && batch.candidates[index].status !== "quarantined"
    ).length,
    terminalStates: results.length
  };

  return {
    schemaVersion: "1.0.0",
    runId: batch.runId,
    generatedAt,
    policyVersion,
    mode: "dry_run",
    manifest: batch.manifest,
    summary,
    candidates: results,
    policy: {
      existingPublicationGateAdapterReused: true,
      existingElevenGateReadinessEngineReused: true,
      contradictionRegisterReused: true,
      networkAccessAllowed: false,
      documentDownloadAllowed: false,
      sourceRegistryMutationAllowed: false,
      evidenceRegistryMutationAllowed: false,
      catalogMutationAllowed: false,
      publicationAllowed: false,
      publicationActionPerformed: false
    }
  };
}
