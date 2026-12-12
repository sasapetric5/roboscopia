import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildParol6CiStatusReports } from "../scripts/parol6-ci-status-reports.mjs";

const pkg = await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8").then(JSON.parse);
const NOW = "2026-12-12T12:00:00.000Z";

test("records that original PDF extraction and technical review were not run in CI", () => {
  const reports = buildParol6CiStatusReports(pkg, NOW);
  assert.equal(reports.localEvidence.status, "NOT_RUN_SOURCE_NOT_PROVIDED_TO_CI");
  assert.equal(reports.localEvidence.execution.pdfRead, false);
  assert.equal(reports.localEvidence.execution.extractionPerformed, false);
  assert.equal(reports.localEvidence.counts.expectedRegisteredClaims, 21);
  assert.equal(reports.localEvidence.counts.extractedCandidates, null);
  assert.equal(reports.localEvidence.policy.sourceDownloaded, false);
  assert.equal(reports.localEvidence.policy.processingPerformed, false);
  assert.equal(reports.technicalClaimReview.status, "NOT_RUN_SOURCE_NOT_PROVIDED_TO_CI");
  assert.equal(reports.technicalClaimReview.counts.expectedReviewGroups, 7);
  assert.equal(reports.technicalClaimReview.counts.reviewGroupsGenerated, 0);
  assert.deepEqual(reports.technicalClaimReview.reviewGroups, []);
  assert.equal(reports.technicalClaimReview.policy.humanApprovalRequired, true);
  assert.equal(reports.technicalClaimReview.policy.automaticApproval, false);
  assert.equal(reports.technicalClaimReview.policy.catalogMutation, false);
});

test("fails closed on an unexpected package identity or invalid document digest", () => {
  assert.throws(() => buildParol6CiStatusReports({ ...pkg, id: "other-document" }, NOW), /identity/);
  const invalid = structuredClone(pkg);
  invalid.document.sha256 = "not-a-digest";
  assert.throws(() => buildParol6CiStatusReports(invalid, NOW), /identity is incomplete/);
});
