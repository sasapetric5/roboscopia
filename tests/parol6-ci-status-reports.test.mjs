import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildParol6CiStatusReports } from "../scripts/parol6-ci-status-reports.mjs";

const pkg = await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8").then(JSON.parse);
const workflow = await readFile(new URL("../.github/workflows/data-quality.yml", import.meta.url), "utf8");
const NOW = "2026-12-13T12:00:00.000Z";

test("records PAROL6 CI as not run without claiming PDF extraction", () => {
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
  assert.equal(reports.technicalClaimReview.policy.routineClaimByClaimHumanReview, false);
  assert.equal(reports.technicalClaimReview.policy.ownerReviewOnlyForRightsClearedQuarantineExceptions, true);
  assert.equal(reports.technicalClaimReview.policy.ownerApprovalRequested, false);
  assert.equal(reports.technicalClaimReview.policy.automaticApproval, false);
  assert.equal(reports.technicalClaimReview.policy.catalogMutation, false);
});

test("requires scoped PROCESS permission and does not infer DOWNLOAD permission", () => {
  assert.deepEqual(pkg.rights.operationScope, ["PROCESS"]);
  assert.throws(() => buildParol6CiStatusReports({
    ...pkg, rights: { ...pkg.rights, operationScope: ["PROCESS", "DOWNLOAD"] }
  }, NOW), /identity or scoped processing rights/);
  assert.throws(() => buildParol6CiStatusReports({
    ...pkg, rights: { ...pkg.rights, operationScope: [] }
  }, NOW), /identity or scoped processing rights/);
});

test("fails closed on wrong package identity or invalid document digest", () => {
  assert.throws(() => buildParol6CiStatusReports({ ...pkg, id: "other-document" }, NOW), /identity/);
  const invalid = structuredClone(pkg);
  invalid.document.sha256 = "not-a-digest";
  assert.throws(() => buildParol6CiStatusReports(invalid, NOW), /identity or scoped processing rights/);
});

test("CI workflow never downloads or reads the original PAROL6 PDF", () => {
  assert.match(workflow, /parol6-ci-status-reports\.mjs --output-dir artifacts\/phase1/);
  assert.match(workflow, /parol6-pdf-reproducibility\.mjs --ci-status/);
  assert.doesNotMatch(workflow, /PDF_URL|PAROL6-original\.pdf|run-parol6-evidence-pipeline\.mjs|curl[^\n]*PAROL6/i);
});
