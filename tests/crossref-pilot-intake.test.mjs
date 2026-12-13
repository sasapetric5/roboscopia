import test from "node:test";
import assert from "node:assert/strict";
import { importCrossrefMetadata } from "../adapters/crossref-metadata-import.mjs";
import { buildAutonomousProductionBatch } from "../scripts/autonomous-production-batch.mjs";

test("Crossref discovery proposals enter the common pilot manifest without reshaping", () => {
  const imported = importCrossrefMetadata({ message: { items: [
    {
      DOI: "10.1234/robotics.2026.01",
      title: ["Robotics systems review"],
      URL: "https://doi.org/10.1234/robotics.2026.01"
    },
    {
      DOI: "10.1234/cnc.2026.02",
      title: ["CNC manufacturing review"],
      URL: "https://publisher.example/articles/cnc-2026"
    }
  ] } });

  const report = buildAutonomousProductionBatch({
    candidates: imported.proposals,
    expectedCount: 2,
    generatedAt: "2026-12-12T00:00:00.000Z"
  });

  assert.equal(report.summary.received, 2);
  assert.equal(report.summary.unique, 2);
  assert.equal(report.summary.quarantined, 0);
  assert.deepEqual(report.candidates.map(item => item.id), [
    "crossref:10.1234/robotics.2026.01",
    "crossref:10.1234/cnc.2026.02"
  ]);
  assert.deepEqual(report.candidates.map(item => item.discoveryProvider), ["crossref", "crossref"]);
  assert.deepEqual(report.candidates.map(item => item.normalizedDoi), [
    "10.1234/robotics.2026.01",
    "10.1234/cnc.2026.02"
  ]);
  assert.equal(report.policy.publicationAllowed, false);
  assert.equal(imported.policy.catalogMutationAllowed, false);
});

test("Crossref proposal with credential-bearing landing URL is quarantined by pilot intake", () => {
  const report = buildAutonomousProductionBatch({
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
