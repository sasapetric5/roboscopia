import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { prepareCrawlerEvidenceIntake } from "../adapters/crawler-source-intake.mjs";
import { createCrawlerEvidencePackageProposals } from "../adapters/crawler-evidence-package-proposals.mjs";

const url = "https://docs.example.com/manual";
const source = {
  id: "src-test", url, authorityTier: "manufacturer_primary", reviewStatus: "verified",
  rights: {
    automatedAccessPermitted: true, processingPermitted: true,
    reviewedBy: "reviewer", reviewedAt: "2026-12-01T00:00:00Z",
    basis: "Written permission for automated access and processing.",
  },
};
const markdown = "Robot X\nPayload: 10 kg";
const capturedHash = createHash("sha256").update(markdown, "utf8").digest("hex");
const document = {
  id: "doc-test", sourceId: source.id, url, sha256: capturedHash,
  modelId: "robot-x", modelName: "Robot X", configurationId: "standard",
  revision: "Rev A", documentDate: "2026-11-01",
  rightsEvidence: {
    documentId: "doc-test", documentUrl: url, documentSha256: capturedHash,
    url: "https://docs.example.com/rights", sha256: "b".repeat(64),
    locator: "Terms section 2", evidenceKind: "written_permission",
    licenseId: "CC-BY-4.0", permissions: { process: true },
  },
};

function buildIntake() {
  return prepareCrawlerEvidenceIntake({
    jobId: "job-proposal-1", providerId: "test-provider",
    records: [{ url, title: "Robot X manual", status: "completed", markdown, robotsAllowed: true, robotsCheckedAt: "2026-12-05T11:59:00Z", robotsExpiresAt: "2026-12-06T11:59:00Z" }],
    sourceRegistry: { sources: [source] },
    documentByUrl: { [url]: document },
    now: "2026-12-05T12:00:00Z",
  });
}

test("creates non-canonical proposals with provenance, quote and text-line locator", () => {
  const intakeReport = buildIntake();
  const result = createCrawlerEvidencePackageProposals({
    intakeReport, sourceRegistry: { sources: [source] },
    generatedAt: "2026-12-05T12:01:00Z",
  });
  assert.equal(result.accepted, true);
  assert.ok(result.proposals.length >= 1);
  const proposal = result.proposals.find(item => item.claimCandidate.field === "payload");
  assert.ok(proposal);
  assert.equal(proposal.source.sourceId, source.id);
  assert.equal(proposal.document.documentId, "doc-test");
  assert.equal(proposal.subject.manufacturerId, null);
  assert.equal(proposal.document.sha256, intakeReport.candidates[0].document.sha256);
  assert.equal(proposal.subject.manufacturerId, null);
  assert.equal(proposal.document.captureRepresentation, "crawler_markdown");
  assert.equal(proposal.source.rightsDecisionEvidenceSha256, "b".repeat(64));
  assert.equal(proposal.intakeCandidateId, intakeReport.candidates[0].candidateId);
  assert.equal(proposal.claimCandidate.quote, "Payload: 10 kg");
  assert.deepEqual(proposal.claimCandidate.locator, {
    type: "text_line", page: 1, line: 2, section: "Robot X",
  });
  assert.equal(proposal.review.factualVerification, "not_performed");
  assert.equal(proposal.publication.publicationEligible, false);
  assert.equal(result.policy.canonicalEvidencePackagesMutated, false);
  assert.equal(result.policy.catalogMutationAllowed, false);
});

test("does not convert quarantined, restricted or source-mismatched intake candidates", () => {
  const intakeReport = buildIntake();
  const candidate = intakeReport.candidates[0];
  const restricted = {
    ...intakeReport,
    candidates: [{ ...candidate, rightsDecision: { ...candidate.rightsDecision, status: "RESTRICTED" } }],
  };
  const mismatch = {
    ...intakeReport,
    candidates: [{ ...candidate, sourceProposal: { ...candidate.sourceProposal, sourceId: "src-other" } }],
  };
  assert.equal(createCrawlerEvidencePackageProposals({ intakeReport: restricted, sourceRegistry: { sources: [source] } }).proposals.length, 0);
  assert.equal(createCrawlerEvidencePackageProposals({ intakeReport: mismatch, sourceRegistry: { sources: [source] } }).proposals.length, 0);
});

test("fails closed for malformed top-level inputs", () => {
  assert.equal(createCrawlerEvidencePackageProposals({ intakeReport: {}, sourceRegistry: { sources: [] } }).code,
    "INVALID_INTAKE_OR_SOURCE_REGISTRY");
});
