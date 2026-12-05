import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { atomizeParol6Claims } from "../scripts/parol6-claim-atomizer.mjs";

const pkg = JSON.parse(await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8"));

test("atomizes all 21 canonical PAROL6 claims and preserves parent provenance", () => {
  const result = atomizeParol6Claims(pkg);
  assert.equal(result.parentClaimCount, 21);
  assert.ok(result.atomCount > 21);
  assert.equal(new Set(result.atoms.map((atom) => atom.atomId)).size, result.atomCount);
  for (const atom of result.atoms) {
    assert.equal(typeof atom.parentClaimIndex, "number");
    assert.equal(atom.parentField, pkg.extraction.claims[atom.parentClaimIndex].field);
    assert.equal(atom.sourceLocator, pkg.extraction.claims[atom.parentClaimIndex].locator);
    assert.ok(atom.specification);
    assert.ok(atom.qualifier);
    assert.equal(atom.factualVerification, "not_performed");
    assert.equal(atom.humanReview, "pending");
    assert.equal(atom.publicationEligible, false);
  }
});

test("keeps reach endpoints and payload wording as separate qualified atoms", () => {
  const { atoms } = atomizeParol6Claims(pkg);
  const reach = atoms.filter((atom) => atom.parentField === "Reach");
  assert.deepEqual(reach.map((atom) => [atom.value, atom.unit]), [[408, "mm"], [434, "mm"]]);
  assert.match(reach[0].qualifier, /flange/);
  assert.match(reach[1].qualifier, /TCP/);
  const payload = atoms.filter((atom) => atom.parentField === "Payload");
  assert.equal(payload.length, 2);
  assert.match(payload[1].qualifier, /across full workspace/);
  assert.match(payload[1].qualifier, /at full reach/);
  assert.match(payload[1].qualifier, /discrepancy/);
});

test("keeps Python API and Commander speeds distinct, including tool modes", () => {
  const { atoms } = atomizeParol6Claims(pkg);
  const speeds = atoms.filter((atom) => atom.parentField === "Speed limits");
  assert.equal(speeds.length, 16);
  assert.ok(speeds.some((atom) => atom.specification === "joint_4_python_api_speed" && atom.value === 141 && atom.unit === "°/s"));
  assert.ok(speeds.some((atom) => atom.specification === "joint_4_commander_speed" && atom.value === 309 && atom.unit === "°/s"));
  assert.ok(speeds.some((atom) => atom.specification === "tool_linear_api_speed" && atom.value === 200 && atom.unit === "mm/s"));
  assert.ok(speeds.some((atom) => atom.specification === "tool_linear_commander_speed" && atom.value === 60 && atom.unit === "mm/s"));
});

test("fails closed if the package is not the canonical 21-claim input", () => {
  assert.throws(() => atomizeParol6Claims({ extraction: { claims: [] } }), /canonical 21-claim package/);
});
