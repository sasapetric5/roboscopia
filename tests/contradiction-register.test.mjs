import test from "node:test";
import assert from "node:assert/strict";
import { buildContradictionRegister } from "../scripts/contradiction-register.mjs";

test("flags same-model same-configuration scalar disagreements without choosing a winner", () => {
  const claims = [
    { claimId: "claim-a", modelId: "robot-1", specification: "payload", configurationId: "rev-A", value: 10, unit: "kg", sourceId: "source-a", evidenceLocator: { page: 4 } },
    { claimId: "claim-b", modelId: "robot-1", specification: "maximum payload", configurationId: "rev-A", value: 12, unit: "kg", sourceId: "source-b", evidenceLocator: { page: 8 } },
    { claimId: "claim-c", modelId: "robot-1", specification: "payload", configurationId: "rev-A", value: 10, unit: "kg", sourceId: "source-c" }
  ];
  const report = buildContradictionRegister({ claims });
  assert.equal(report.counts.reconciledClaims, 3);
  assert.equal(report.counts.conflictGroups, 1);
  assert.equal(report.groups[0].status, "potential_conflict");
  assert.deepEqual(report.groups[0].values.map(item => item.value), [10, 12, 10]);
  assert.equal(report.groups[0].values[1].evidenceLocator.page, 8);
  assert.equal(report.policy.automaticWinnerSelection, false);
  assert.equal(report.policy.publicationAllowed, false);
});

test("keeps different configurations separate", () => {
  const report = buildContradictionRegister({ claims: [
    { claimId: "a", modelId: "robot-1", specification: "payload", configurationId: "A", value: 10, unit: "kg" },
    { claimId: "b", modelId: "robot-1", specification: "payload", configurationId: "B", value: 12, unit: "kg" }
  ] });
  assert.equal(report.groups.length, 0);
  assert.equal(report.counts.conflictGroups, 0);
});

test("requires comparison review when units differ or qualifiers exist", () => {
  const report = buildContradictionRegister({ claims: [
    { claimId: "a", modelId: "robot-1", specification: "reach", configurationId: "rev-A", value: 1000, unit: "mm" },
    { claimId: "b", modelId: "robot-1", specification: "reach", configurationId: "rev-A", value: 1, unit: "m" },
    { claimId: "c", modelId: "robot-2", specification: "payload", configurationId: "rev-A", value: 10, unit: "kg", qualifier: "up to" },
    { claimId: "d", modelId: "robot-2", specification: "payload", configurationId: "rev-A", value: 12, unit: "kg" }
  ] });
  assert.equal(report.counts.comparisonRequiredGroups, 2);
  assert.ok(report.groups.every(group => group.status === "comparison_required"));
});

test("unknown configuration scope never becomes a confirmed same-scope conflict", () => {
  const report = buildContradictionRegister({ claims: [
    { claimId: "unknown-a", modelId: "robot-1", specification: "payload", value: 10, unit: "kg" },
    { claimId: "unknown-b", modelId: "robot-1", specification: "payload", value: 12, unit: "kg" }
  ] });
  assert.equal(report.counts.conflictGroups, 0);
  assert.equal(report.counts.comparisonRequiredGroups, 1);
  assert.deepEqual(report.groups[0].reasonCodes, ["CONFIGURATION_SCOPE_UNSPECIFIED"]);
});

test("rejects duplicate claim IDs instead of conflating their audit links", () => {
  assert.throws(() => buildContradictionRegister({ claims: [
    { claimId: "same", modelId: "robot-1", specification: "mass", value: 30, unit: "kg" },
    { claimId: "same", modelId: "robot-1", specification: "mass", value: 31, unit: "kg" }
  ] }), /DUPLICATE_CLAIM_ID/);
});

test("quarantines incomplete claims but reconciles every input row", () => {
  const report = buildContradictionRegister({ claims: [
    { claimId: "good", modelId: "robot-1", specification: "mass", value: 30, unit: "kg" },
    { claimId: "bad", specification: "mass", value: 31, unit: "kg" }
  ] });
  assert.equal(report.counts.reconciledClaims, 2);
  assert.equal(report.counts.quarantinedClaims, 1);
  assert.equal(report.claims[1].status, "quarantined");
});

test("does not mutate original claim objects", () => {
  const claims = [{ claimId: "a", modelId: "robot-1", specification: "mass", value: 30, unit: "kg" }];
  const before = structuredClone(claims);
  buildContradictionRegister({ claims });
  assert.deepEqual(claims, before);
});
