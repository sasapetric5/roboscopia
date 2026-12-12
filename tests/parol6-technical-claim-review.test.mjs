import test from "node:test";
import assert from "node:assert/strict";
import { buildParol6TechnicalClaimReview } from "../scripts/parol6-technical-claim-review.mjs";

const sha = "e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f";
const fields = [
  ["reach", 53, "408 mm to flange; 434 mm to standard gripper TCP"],
  ["payload", 53, "1 kg near base; 0.5 kg across full workspace"],
  ["repeatability", 53, "0.1 mm"],
  ["power", 53, "About 40 W typical"],
  ["operating_temperature", 54, "Room temperature"],
  ...[53,54,55,56,57,58].map((page, i) => ["joint_ranges", 54, "J" + (i + 1) + " range"]),
  ...[54,54,54,55,55,55].map((page, i) => ["joint_speed_limits", page, "J" + (i + 1) + " speed"]),
  ["tool_speed_limits", 55, "Tool linear speed"],
  ["tool_speed_limits", 55, "Tool angular speed"],
];
const report = {
  packageId: "source-robotics-parol6-manual-release1-2026-a",
  documentSha256: sha,
  reproducibilityReport: { documentId: "source-robotics-parol6-manual-release1-2026-a" },
  extractionDiagnostics: { candidates: fields.map(([field, page, value], i) => ({
    candidateId: "candidate-" + i, field, extractedValue: value, evidenceQuote: field + ": " + value,
    evidenceLocator: { page, line: i + 1 }, reviewStatus: "extracted_unverified",
  })) },
};

test("builds seven technical review groups from the actual PDF extraction report", () => {
  const result = buildParol6TechnicalClaimReview(report);
  assert.equal(result.counts.reviewGroups, 7);
  assert.equal(result.counts.groupsWithRequiredLocators, 7);
  assert.equal(result.reviewGroups.find((x) => x.id === "joint_ranges").extractedCandidates.length, 6);
  assert.equal(result.reviewGroups.find((x) => x.id === "speed_limits").extractedCandidates.length, 8);
});

test("keeps value comparison, factual verification, approval and publication pending", () => {
  const result = buildParol6TechnicalClaimReview(report);
  assert.ok(result.reviewGroups.every((group) =>
    group.valueComparison === "not_performed" &&
    group.factualVerification === "not_performed" &&
    group.humanClaimApproval === "pending" &&
    group.publicationDecision === "not_decided"));
  assert.equal(result.policy.catalogMutation, false);
  assert.equal(result.policy.automaticApproval, false);
  assert.equal(result.policy.automaticPublication, false);
});

test("fails closed on a different PDF hash or missing required extracted locator", () => {
  assert.throws(() => buildParol6TechnicalClaimReview({ ...report, documentSha256: "0".repeat(64) }), /exact registered PDF/);
  const incomplete = structuredClone(report);
  incomplete.extractionDiagnostics.candidates = incomplete.extractionDiagnostics.candidates.filter((x) => x.field !== "operating_temperature");
  assert.throws(() => buildParol6TechnicalClaimReview(incomplete), /No extracted candidates.*operating_temperature/);
});
