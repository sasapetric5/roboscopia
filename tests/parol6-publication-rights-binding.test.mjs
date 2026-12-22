import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluateAutonomousProductionPilot } from "../scripts/autonomous-production-pilot.mjs";

const NOW = "2026-12-22T12:00:00.000Z";
const QUALITY_GATES = Object.fromEntries([
  "content", "publication_rights", "seo", "internal_links",
  "external_sources", "security", "duplicates", "freshness"
].map(name => [name, { status: "passed" }]));

async function fixture() {
  const evidencePackage = JSON.parse(await readFile(
    new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8"
  ));
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  const canonicalSource = db.sources.find(source => source.id === evidencePackage.document.sourceId);
  assert.ok(canonicalSource);

  const candidate = {
    id: "parol6-publication-rights-test",
    discoveryProvider: "registered-evidence-package",
    canonicalUrl: evidencePackage.document.sourceUrl,
    evidencePackage,
    canonicalSource,
    candidateRecord: {
      id: "parol6-publication-rights-test",
      sourceId: evidencePackage.document.sourceId,
      documentSha256: evidencePackage.document.sha256,
      claims: [],
      mediaAssets: []
    },
    sourceVerificationReport: { claims: [], sources: [] },
    matchingReport: { matches: [], policy: { catalogMutated: false, automaticApproval: false } },
    qualityGates: structuredClone(QUALITY_GATES)
  };
  return { candidate, evidencePackage };
}

function publicationRightsReport(evidencePackage) {
  const license = evidencePackage.rights.licenseEvidence;
  return {
    reviewStatus: "verified",
    operation: "PUBLIC_DISPLAY",
    sourceId: evidencePackage.document.sourceId,
    documentId: evidencePackage.id,
    documentSha256: evidencePackage.document.sha256,
    reviewedBy: "independent-rights-reviewer",
    reviewedAt: NOW,
    evidenceLocator: "PDF p.8, license notice and recorded publication-rights decision",
    decision: {
      status: "APPROVED",
      operation: "PUBLIC_DISPLAY",
      evidence: {
        sourceId: evidencePackage.document.sourceId,
        documentId: evidencePackage.id,
        licenseId: license.licenseId,
        evidenceSha256: license.sha256
      }
    }
  };
}

function evaluate(candidate) {
  return evaluateAutonomousProductionPilot({
    candidates: [candidate],
    expectedCount: 1,
    generatedAt: NOW
  }).candidates[0];
}

test("PROCESS-only PAROL6 rights cannot satisfy publication_rights even when generic quality gate says passed", async () => {
  const { candidate } = await fixture();
  const result = evaluate(candidate);

  assert.equal(result.rightsAssessment.counts.approved, 1);
  assert.equal(result.rightsAssessment.decisions.find(item => item.operation === "PROCESS").status, "APPROVED");
  assert.equal(result.rightsAssessment.decisions.find(item => item.operation === "PUBLIC_DISPLAY").status, "QUARANTINED");
  assert.equal(result.publicationRightsAssessment.status, "needs_verification");
  assert.equal(result.publicationRightsAssessment.reasonCodes[0], "SCOPED_PROCESSING_DOES_NOT_GRANT_PUBLICATION");
  assert.equal(result.readiness.gates.find(item => item.name === "publication_rights").status, "needs_verification");
  assert.notEqual(result.readiness.decision, "publish");
  assert.equal(result.publicationActionPerformed, false);
});

test("separate exact-document PUBLIC_DISPLAY review can satisfy only the publication-rights gate", async () => {
  const { candidate, evidencePackage } = await fixture();
  candidate.publicationRightsReport = publicationRightsReport(evidencePackage);
  const result = evaluate(candidate);

  assert.equal(result.publicationRightsAssessment.status, "passed");
  assert.equal(result.readiness.gates.find(item => item.name === "publication_rights").status, "passed");
  assert.equal(result.readiness.decision, "needs_verification");
  assert.equal(result.readiness.publishEligible, false);
  assert.equal(result.publicationActionPerformed, false);
});

test("publication rights report with a different document hash is quarantined", async () => {
  const { candidate, evidencePackage } = await fixture();
  candidate.publicationRightsReport = publicationRightsReport(evidencePackage);
  candidate.publicationRightsReport.documentSha256 = "0".repeat(64);
  const result = evaluate(candidate);

  assert.equal(result.publicationRightsAssessment.status, "quarantine");
  assert.equal(result.publicationRightsAssessment.reasonCodes[0], "PUBLICATION_RIGHTS_REPORT_IDENTITY_OR_DECISION_INVALID");
  assert.equal(result.readiness.gates.find(item => item.name === "publication_rights").status, "quarantine");
  assert.equal(result.readiness.publishEligible, false);
});

test("publication rights report with future review timestamp is quarantined", async () => {
  const { candidate, evidencePackage } = await fixture();
  candidate.publicationRightsReport = publicationRightsReport(evidencePackage);
  candidate.publicationRightsReport.reviewedAt = "2027-01-01T00:00:00.000Z";
  const result = evaluate(candidate);

  assert.equal(result.publicationRightsAssessment.status, "quarantine");
  assert.equal(result.readiness.gates.find(item => item.name === "publication_rights").status, "quarantine");
  assert.equal(result.publicationActionPerformed, false);
});

test("publication rights report cannot be detached from the candidate record hash", async () => {
  const { candidate, evidencePackage } = await fixture();
  candidate.publicationRightsReport = publicationRightsReport(evidencePackage);
  candidate.candidateRecord.documentSha256 = "0".repeat(64);
  const result = evaluate(candidate);

  assert.equal(result.publicationRightsAssessment.status, "quarantine");
  assert.equal(result.readiness.gates.find(item => item.name === "publication_rights").status, "quarantine");
  assert.equal(result.readiness.publishEligible, false);
});

test("publication rights decision cannot be reused for another source, document or license evidence", async () => {
  for (const mutate of [
    report => { report.sourceId = "src-other"; },
    report => { report.documentId = "document-other"; },
    report => { report.decision.evidence.licenseId = "MIT"; },
    report => { report.decision.evidence.evidenceSha256 = "f".repeat(64); },
    report => { report.decision.status = "QUARANTINED"; }
  ]) {
    const { candidate, evidencePackage } = await fixture();
    candidate.publicationRightsReport = publicationRightsReport(evidencePackage);
    mutate(candidate.publicationRightsReport);
    const result = evaluate(candidate);
    assert.equal(result.publicationRightsAssessment.status, "quarantine");
    assert.equal(result.readiness.publishEligible, false);
  }
});
