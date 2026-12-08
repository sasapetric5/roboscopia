import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { processRoboscopiaCrawlerResults } from "../adapters/roboscopia-crawler-evidence-pipeline.mjs";

const url = "https://docs.example.com/manual";
const markdown = "Robot X\nPayload: 10 kg";
const hash = createHash("sha256").update(markdown, "utf8").digest("hex");
const source = {
  id: "src-pipeline", url, authorityTier: "manufacturer_primary", reviewStatus: "verified",
  rights: {
    automatedAccessPermitted: true, processingPermitted: true,
    reviewedBy: "rights-reviewer", reviewedAt: "2026-12-01T00:00:00Z",
    basis: "Documented permission for processing the exact captured page.",
  },
};
const document = {
  id: "doc-pipeline", sourceId: source.id, url, sha256: hash,
  modelId: "robot-x", modelName: "Robot X", manufacturerId: "manufacturer-x", configurationId: "standard",
  revision: "captured-2026-12-05", documentDate: "2026-12-05",
  rightsEvidence: {
    documentId: "doc-pipeline", documentUrl: url, documentSha256: hash,
    url: "https://docs.example.com/rights", sha256: "b".repeat(64),
    locator: "Terms section 2", evidenceKind: "written_permission",
    licenseId: "CC-BY-4.0", permissions: { process: true },
  },
};
const base = {
  jobId: "job-pipeline-1",
  providerId: "fixture-provider",
  records: [{ url, title: "Robot X manual", status: "completed", markdown }],
  sourceRegistry: { sources: [source] },
  documentByUrl: { [url]: document },
  generatedAt: "2026-12-05T12:00:00Z",
};

test("runs a complete safe crawler-to-review pipeline without canonical mutation", async () => {
  const registryBefore = structuredClone(base.sourceRegistry);
  const result = await processRoboscopiaCrawlerResults({
    ...base,
    authorizeRobots: async ({ url }) => ({ url, allowed: true, checkedAt: "2026-12-05T11:59:00Z", expiresAt: "2026-12-06T11:59:00Z" }),
  });
  assert.equal(result.status, "completed");
  assert.equal(result.counts.pagesRobotsCleared, 1);
  assert.equal(result.intakeReport.candidates[0].rightsDecision.status, "APPROVED");
  assert.equal(result.intakeReport.candidates[0].extractionReport.candidates[0].manufacturerId, "manufacturer-x");
  assert.equal(result.proposalReport.proposals[0].subject.manufacturerId, "manufacturer-x");
  assert.ok(result.proposalReport.proposals.some(item => item.claimCandidate.field === "payload"));
  assert.equal(result.reviewQueue.counts.open, result.reviewQueue.counts.total);
  assert.equal(result.reviewQueue.counts.proposalItems, result.proposalReport.proposals.length);
  assert.equal(result.reviewQueue.items[0].reviewRequired, true);
  assert.equal(result.intakeReport.candidates[0].productTaxonomy.status, "review_required");
  assert.equal(result.reviewQueue.items[0].productTaxonomy.status, "review_required");
  assert.equal(result.counts.taxonomyReviewRequired, 1);
  assert.equal(result.policy.taxonomyCanApprovePublication, false);
  assert.equal(result.policy.persistencePerformed, false);
  assert.equal(result.policy.catalogMutationAllowed, false);
  assert.deepEqual(base.sourceRegistry, registryBefore);
});

test("robots denial creates a blocked review item and prevents extraction", async () => {
  const result = await processRoboscopiaCrawlerResults({
    ...base,
    authorizeRobots: async ({ url }) => ({ url, allowed: false, checkedAt: "2026-12-05T11:59:00Z", expiresAt: "2026-12-06T11:59:00Z" }),
  });
  assert.equal(result.counts.pagesRobotsCleared, 0);
  assert.equal(result.proposalReport.proposals.length, 0);
  assert.equal(result.intakeReport.candidates[0].document.textForExtraction, null);
  assert.ok(result.reviewQueue.items[0].blockerCodes.includes("ROBOTS_NOT_CLEARED"));
});

test("robots authorization exceptions and stale timestamps fail closed", async () => {
  const failed = await processRoboscopiaCrawlerResults({
    ...base, authorizeRobots: async () => { throw new Error("robots service unavailable"); },
  });
  const stale = await processRoboscopiaCrawlerResults({
    ...base, authorizeRobots: async ({ url }) => ({ url, allowed: true, checkedAt: "2026-12-04T11:59:00Z", expiresAt: "2026-12-04T12:00:00Z" }),
  });
  assert.equal(failed.proposalReport.proposals.length, 0);
  assert.equal(stale.proposalReport.proposals.length, 0);
  assert.equal(failed.reviewQueue.counts.blockedItems, 1);
  assert.equal(stale.reviewQueue.counts.blockedItems, 1);
});

test("robots authorization must bind to the exact URL and an unexpired policy window", async () => {
  const mismatch = await processRoboscopiaCrawlerResults({
    ...base,
    authorizeRobots: async () => ({
      url: "https://other.example.com/manual", allowed: true,
      checkedAt: "2026-12-05T11:59:00Z", expiresAt: "2026-12-06T11:59:00Z",
    }),
  });
  assert.equal(mismatch.proposalReport.proposals.length, 0);
  assert.ok(mismatch.reviewQueue.items[0].blockerCodes.includes("ROBOTS_NOT_CLEARED"));
});


test("classifies crawler product candidates and exposes multi-label taxonomy in the review queue", async () => {
  const result = await processRoboscopiaCrawlerResults({
    ...base,
    records: [{ ...base.records[0], title: "Industrial COBOT" }],
    authorizeRobots: async ({ url }) => ({ url, allowed: true, checkedAt: "2026-12-05T11:59:00Z", expiresAt: "2026-12-06T11:59:00Z" }),
  });
  const taxonomy = result.intakeReport.candidates[0].productTaxonomy;
  assert.equal(taxonomy.status, "classified");
  assert.deepEqual(taxonomy.categories.map(item => item.id), ["robotics.collaborative_robot"]);
  assert.deepEqual(result.reviewQueue.items[0].productTaxonomy.categories.map(item => item.id), ["robotics.collaborative_robot"]);
  assert.equal(result.counts.taxonomyClassified, 1);
  assert.equal(result.policy.catalogMutationAllowed, false);
  assert.equal(result.policy.publicationEligible, false);
});
