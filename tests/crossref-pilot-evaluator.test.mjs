import test from "node:test";
import assert from "node:assert/strict";
import { importCrossrefMetadata } from "../adapters/crossref-metadata-import.mjs";
import { evaluateAutonomousProductionPilot } from "../scripts/autonomous-production-pilot.mjs";

test("Crossref proposals pass through the complete pilot evaluator and fail closed without evidence", () => {
  const imported = importCrossrefMetadata({ message: { items: [{
    DOI: "10.1234/robotics.2026.99",
    title: ["Robotics technical publication"],
    URL: "https://publisher.example/robotics-technical-publication"
  }] } });
  const report = evaluateAutonomousProductionPilot({
    candidates: imported.proposals,
    expectedCount: 1,
    generatedAt: "2026-12-12T08:00:00.000Z"
  });

  assert.equal(report.summary.received, 1);
  assert.equal(report.summary.reconciled, 1);
  assert.equal(report.candidates[0].candidateId, "crossref:10.1234/robotics.2026.99");
  assert.equal(report.candidates[0].status, "needs_verification");
  assert.equal(report.candidates[0].readiness.counts.needsVerification, 11);
  assert.equal(report.candidates[0].publicationActionPerformed, false);
  assert.equal(report.policy.documentDownloadAllowed, false);
  assert.equal(report.policy.sourceRegistryMutationAllowed, false);
  assert.equal(report.policy.evidenceRegistryMutationAllowed, false);
  assert.equal(report.policy.catalogMutationAllowed, false);
  assert.equal(report.policy.publicationAllowed, false);
});

test("Crossref proposal with credential-bearing URL remains quarantined end-to-end", () => {
  const report = evaluateAutonomousProductionPilot({
    candidates: [{
      proposalId: "crossref:10.1234/secret",
      discoveryProvider: "crossref",
      doi: "10.1234/secret",
      landingUrl: "https://publisher.example/paper?access_token=do-not-retain"
    }],
    expectedCount: 1
  });
  assert.equal(report.candidates[0].status, "quarantined");
  assert.ok(report.candidates[0].reasonCodes.includes("SENSITIVE_URL_QUERY_PARAMETER"));
  assert.equal(JSON.stringify(report).includes("do-not-retain"), false);
});
