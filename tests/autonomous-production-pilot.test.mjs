import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluateAutonomousProductionPilot } from "../scripts/autonomous-production-pilot.mjs";

const qualityGates = Object.fromEntries([
  "content", "publication_rights", "seo", "internal_links",
  "external_sources", "security", "duplicates", "freshness"
].map(name => [name, { status: "passed" }]));

function eligibleCandidate(id = "candidate-001") {
  const hash = "a".repeat(64);
  return {
    id,
    discoveryProvider: "manufacturer-sitemap",
    canonicalUrl: "https://manufacturer.example/robot/specification.pdf",
    candidateRecord: {
      id,
      claims: [{
        claimId: "claim-1", modelId: "robot-1", sourceId: "source-1",
        sourceUrl: "https://manufacturer.example/robot/specification.pdf",
        specification: "payload", configurationId: "rev-A", value: 10, unit: "kg"
      }],
      mediaAssets: [{
        id: "asset-1", documentId: "document-1", sha256: hash, sourceId: "source-1"
      }]
    },
    sourceVerificationReport: {
      claims: [{
        claimId: "claim-1", sourceId: "source-1", outcome: "supported",
        evidenceLocator: "page 4, Payload", reviewedBy: "reviewer",
        reviewedAt: "2026-12-12T08:00:00.000Z"
      }],
      sources: [{ sourceId: "source-1", sourceReviewStatus: "verified" }]
    },
    matchingReport: {
      policy: { catalogMutated: false, automaticApproval: false },
      matches: [{
        claimId: "claim-1", status: "value_match_unverified", valueComparison: "equal",
        identity: { sameModel: true, sameSourceId: true },
        evidence: {
          exactMatch: true, modelId: "robot-1", sourceId: "source-1",
          documentSha256: hash, evidenceQuote: "Payload 10 kg",
          evidenceLocator: "page 4, Payload"
        }
      }]
    },
    rightsDecisions: [{
      assetId: "asset-1", operation: "PUBLIC_DISPLAY",
      decision: {
        status: "APPROVED", operation: "PUBLIC_DISPLAY",
        evidence: { assetId: "asset-1", documentId: "document-1", evidenceSha256: hash }
      }
    }],
    qualityGates
  };
}

test("reconciles an exact 100-candidate manifest and never publishes", () => {
  const candidates = Array.from({ length: 100 }, (_, i) => {
    const item = eligibleCandidate("candidate-" + String(i + 1).padStart(3, "0"));
    item.canonicalUrl = "https://manufacturer.example/docs/" + (i + 1) + ".pdf";
    item.candidateRecord.id = item.id;
    return item;
  });
  const report = evaluateAutonomousProductionPilot({
    candidates, generatedAt: "2026-12-12T08:00:00.000Z"
  });
  assert.equal(report.summary.reconciled, 100);
  assert.equal(report.summary.terminalStates, 100);
  assert.equal(report.summary.readyDryRun, 100);
  assert.equal(report.candidates[0].readiness.counts.required, 11);
  assert.equal(report.policy.publicationAllowed, false);
  assert.equal(report.policy.publicationActionPerformed, false);
});

test("deduplicates candidates before gate evaluation and retains the duplicate link", () => {
  const first = eligibleCandidate("candidate-001");
  const second = eligibleCandidate("candidate-002");
  second.canonicalUrl = first.canonicalUrl;
  const report = evaluateAutonomousProductionPilot({
    candidates: [first, second], expectedCount: 2
  });
  assert.equal(report.candidates[0].status, "ready_dry_run");
  assert.equal(report.candidates[1].status, "duplicate");
  assert.equal(report.candidates[1].canonicalCandidateId, "candidate-001");
  assert.equal(report.summary.reconciled, 2);
});

test("unresolved technical contradictions prevent dry-run readiness", () => {
  const item = eligibleCandidate();
  item.candidateRecord.claims.push({
    claimId: "claim-2", modelId: "robot-1", sourceId: "source-2",
    sourceUrl: "https://other.example/spec.pdf",
    specification: "maximum payload", configurationId: "rev-A", value: 12, unit: "kg"
  });
  item.sourceVerificationReport.claims.push({
    claimId: "claim-2", sourceId: "source-2", outcome: "supported",
    evidenceLocator: "page 8", reviewedBy: "reviewer",
    reviewedAt: "2026-12-12T08:00:00.000Z"
  });
  item.sourceVerificationReport.sources.push({ sourceId: "source-2", sourceReviewStatus: "verified" });
  item.matchingReport.matches.push({
    claimId: "claim-2", status: "value_match_unverified", valueComparison: "equal",
    identity: { sameModel: true, sameSourceId: true },
    evidence: {
      exactMatch: true, modelId: "robot-1", sourceId: "source-2",
      documentSha256: "b".repeat(64), evidenceQuote: "Maximum payload 12 kg",
      evidenceLocator: "page 8"
    }
  });
  const report = evaluateAutonomousProductionPilot({ candidates: [item], expectedCount: 1 });
  assert.equal(report.candidates[0].status, "needs_verification");
  assert.ok(report.candidates[0].readiness.reasonCodes.includes("FACTS_TECHNICAL_CONTRADICTION_REQUIRES_RESOLUTION"));
});

test("reports scoped processing rights without granting download or publication rights", async () => {
  const item = eligibleCandidate();
  item.candidateRecord.mediaAssets = [];
  item.qualityGates = { ...qualityGates, publication_rights: { status: "needs_verification", reasonCodes: ["PUBLICATION_RIGHTS_NOT_APPROVED"] } };
  item.evidencePackage = JSON.parse(await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8"));
  item.candidateRecord.sourceId = item.evidencePackage.document.sourceId;
  item.candidateRecord.documentSha256 = item.evidencePackage.document.sha256;
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  item.canonicalSource = db.sources.find(source => source.id === "src-0020");
  const documentId = "source-robotics-parol6-manual-release1-2026-a";
  const documentHash = item.evidencePackage.document.sha256;
  item.acquisitionReport = {
    acquisitionStatus: "locally_processed_after_reviewer_permission",
    source: {
      sourceId: item.evidencePackage.document.sourceId,
      evidenceDocumentId: documentId,
      sourcePageUrl: item.evidencePackage.document.sourceUrl
    },
    localDocument: { sha256: documentHash },
    rightsReview: { processingPermitted: true },
    verification: { factualVerification: "not_performed", catalogMutation: false },
    extraction: {
      document: {
        sourceId: item.evidencePackage.document.sourceId,
        documentId,
        sha256: documentHash,
        sourceUrl: item.evidencePackage.document.sourceUrl
      },
      policy: {
        pdfDownloaded: false, sourcePageFetched: false, catalogMutated: false,
        factualVerificationPerformed: false, automaticApproval: false
      },
      candidates: [{
        candidateId: "parol6-candidate-1", sourceId: item.evidencePackage.document.sourceId,
        documentId, documentSha256: documentHash, evidenceQuote: "Payload: 1 kg",
        evidenceLocator: { page: 53, line: 12 }, reviewStatus: "extracted_unverified",
        factualVerification: "not_performed"
      }]
    }
  };

  const report = evaluateAutonomousProductionPilot({
    candidates: [item], expectedCount: 1, generatedAt: "2026-12-12T08:00:00.000Z"
  });
  const result = report.candidates[0];
  assert.equal(result.processingEligible, true);
  assert.equal(result.acquisitionBinding.status, "bound_for_review");
  assert.equal(result.acquisitionBinding.policy.publicationEligible, false);
  assert.equal(result.rightsAssessment.counts.approved, 1);
  assert.equal(result.rightsAssessment.decisions.find(decision => decision.operation === "PROCESS").status, "APPROVED");
  for (const operation of ["AUTOMATED_ACCESS", "DOWNLOAD", "PUBLIC_DISPLAY", "REDISTRIBUTE", "DERIVATIVE", "COMMERCIAL_USE"]) {
    assert.equal(result.rightsAssessment.decisions.find(decision => decision.operation === operation).status, "QUARANTINED", operation);
  }
  assert.equal(result.readiness.decision, "needs_verification");
  assert.equal(result.readiness.gates.find(gate => gate.name === "publication_rights").status, "needs_verification");
  assert.equal(result.publicationActionPerformed, false);
});

test("quarantined acquisition provenance blocks processing eligibility and facts/provenance gates", async () => {
  const item = eligibleCandidate();
  item.candidateRecord.mediaAssets = [];
  item.evidencePackage = JSON.parse(await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8"));
  item.candidateRecord.sourceId = item.evidencePackage.document.sourceId;
  item.candidateRecord.documentSha256 = item.evidencePackage.document.sha256;
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  item.canonicalSource = db.sources.find(source => source.id === "src-0020");
  item.acquisitionReport = {
    acquisitionStatus: "locally_processed_after_reviewer_permission",
    source: {
      sourceId: "wrong-source",
      evidenceDocumentId: "source-robotics-parol6-manual-release1-2026-a",
      sourcePageUrl: item.evidencePackage.document.sourceUrl
    },
    localDocument: { sha256: item.evidencePackage.document.sha256 },
    rightsReview: { processingPermitted: true },
    verification: { factualVerification: "not_performed", catalogMutation: false },
    extraction: {
      document: {
        sourceId: "wrong-source",
        documentId: "source-robotics-parol6-manual-release1-2026-a",
        sha256: item.evidencePackage.document.sha256,
        sourceUrl: item.evidencePackage.document.sourceUrl
      },
      policy: {
        pdfDownloaded: false, sourcePageFetched: false, catalogMutated: false,
        factualVerificationPerformed: false, automaticApproval: false
      },
      candidates: []
    }
  };
  const report = evaluateAutonomousProductionPilot({ candidates: [item], expectedCount: 1 });
  const result = report.candidates[0];
  assert.notEqual(result.rightsAssessment.decisions.find(decision => decision.operation === "PROCESS").status, "APPROVED");
  assert.equal(result.acquisitionBinding.status, "quarantined");
  assert.equal(result.processingEligible, false);
  assert.equal(result.readiness.gates.find(gate => gate.name === "facts").status, "needs_verification");
  assert.equal(result.readiness.gates.find(gate => gate.name === "provenance").status, "needs_verification");
});

test("processing rights cannot be attached to a different candidate document", async () => {
  const item = eligibleCandidate();
  item.candidateRecord.mediaAssets = [];
  item.qualityGates = { ...qualityGates, publication_rights: { status: "needs_verification", reasonCodes: ["PUBLICATION_RIGHTS_NOT_APPROVED"] } };
  item.evidencePackage = JSON.parse(await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8"));
  item.candidateRecord.sourceId = item.evidencePackage.document.sourceId;
  item.candidateRecord.documentSha256 = "0".repeat(64);
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  item.canonicalSource = db.sources.find(source => source.id === "src-0020");

  const report = evaluateAutonomousProductionPilot({ candidates: [item], expectedCount: 1, generatedAt: "2026-12-12T08:00:00.000Z" });
  const result = report.candidates[0];
  assert.equal(result.rightsAssessment.candidateBinding.status, "mismatch");
  assert.equal(result.processingEligible, false);
});

test("a partial rights-package input is reported fail-closed without granting processing", async () => {
  const item = eligibleCandidate();
  item.evidencePackage = JSON.parse(await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8"));
  const report = evaluateAutonomousProductionPilot({
    candidates: [item], expectedCount: 1, generatedAt: "2026-12-12T08:00:00.000Z"
  });
  const result = report.candidates[0];
  assert.equal(result.processingEligible, false);
  assert.equal(result.rightsAssessment.counts.approved, 0);
  assert.equal(result.rightsAssessment.decisions.find(decision => decision.operation === "PROCESS").status, "QUARANTINED");
});

test("missing upstream reports fail closed for every candidate", () => {
  const item = eligibleCandidate();
  delete item.sourceVerificationReport;
  const report = evaluateAutonomousProductionPilot({ candidates: [item], expectedCount: 1 });
  assert.equal(report.candidates[0].status, "needs_verification");
  assert.equal(report.candidates[0].readiness.counts.needsVerification, 11);
  assert.equal(report.candidates[0].publicationActionPerformed, false);
});


test("reconciles a mixed 100-candidate batch across duplicate, quarantine, evidence, rights and conflict states", () => {
  const candidates = Array.from({ length: 100 }, (_, index) => {
    const item = eligibleCandidate("mixed-" + String(index + 1).padStart(3, "0"));
    item.canonicalUrl = "https://manufacturer.example/mixed/" + (index + 1) + ".pdf";
    item.candidateRecord.id = item.id;
    return item;
  });

  // Ten duplicates remain linked to their original canonical candidates.
  for (let index = 10; index < 20; index++) {
    candidates[index].canonicalUrl = candidates[index - 10].canonicalUrl;
  }

  // Five candidates with credential-bearing URLs are quarantined before evaluation.
  for (let index = 95; index < 100; index++) {
    candidates[index].canonicalUrl += "?token=must-not-be-retained";
  }

  // Five incomplete evidence records fail closed.
  for (let index = 20; index < 25; index++) {
    delete candidates[index].sourceVerificationReport;
  }

  // Five candidates contain unresolved conflicting technical values.
  for (let index = 25; index < 30; index++) {
    const item = candidates[index];
    item.candidateRecord.claims.push({
      claimId: "conflict-" + index,
      modelId: "robot-1",
      sourceId: "source-conflict-" + index,
      sourceUrl: "https://other.example/conflict-" + index + ".pdf",
      specification: "maximum payload",
      configurationId: "rev-A",
      value: 12,
      unit: "kg"
    });
    item.sourceVerificationReport.claims.push({
      claimId: "conflict-" + index,
      sourceId: "source-conflict-" + index,
      outcome: "supported",
      evidenceLocator: "page 8",
      reviewedBy: "reviewer",
      reviewedAt: "2026-12-12T08:00:00.000Z"
    });
    item.sourceVerificationReport.sources.push({
      sourceId: "source-conflict-" + index,
      sourceReviewStatus: "verified"
    });
    item.matchingReport.matches.push({
      claimId: "conflict-" + index,
      status: "value_match_unverified",
      valueComparison: "equal",
      identity: { sameModel: true, sameSourceId: true },
      evidence: {
        exactMatch: true,
        modelId: "robot-1",
        sourceId: "source-conflict-" + index,
        documentSha256: "b".repeat(64),
        evidenceQuote: "Maximum payload 12 kg",
        evidenceLocator: "page 8"
      }
    });
  }

  // Five otherwise complete candidates lack explicit publication-rights approval.
  for (let index = 30; index < 35; index++) {
    candidates[index].qualityGates = {
      ...qualityGates,
      publication_rights: {
        status: "needs_verification",
        reasonCodes: ["PUBLICATION_RIGHTS_NOT_APPROVED"]
      }
    };
  }

  const report = evaluateAutonomousProductionPilot({
    candidates,
    generatedAt: "2026-12-12T08:00:00.000Z"
  });

  assert.deepEqual(report.summary, {
    expected: 100,
    received: 100,
    reconciled: 100,
    uniqueCandidates: 85,
    duplicates: 10,
    inputQuarantined: 5,
    readyDryRun: 70,
    needsVerification: 15,
    quarantinedAfterEvaluation: 0,
    terminalStates: 100
  });
  assert.equal(report.candidates.filter(item => item.status === "duplicate").length, 10);
  assert.equal(report.candidates.filter(item => item.status === "quarantined").length, 5);
  assert.equal(report.candidates.filter(item => item.status === "needs_verification").length, 15);
  assert.equal(report.candidates.filter(item => item.status === "ready_dry_run").length, 70);
  assert.ok(report.candidates.filter(item => item.status === "duplicate")
    .every(item => item.canonicalCandidateId && item.publicationActionPerformed === false));
  assert.ok(report.candidates.every(item => item.publicationActionPerformed === false));
  assert.equal(JSON.stringify(report).includes("must-not-be-retained"), false);
  assert.equal(report.policy.networkAccessAllowed, false);
  assert.equal(report.policy.documentDownloadAllowed, false);
  assert.equal(report.policy.catalogMutationAllowed, false);
  assert.equal(report.policy.publicationAllowed, false);
});
