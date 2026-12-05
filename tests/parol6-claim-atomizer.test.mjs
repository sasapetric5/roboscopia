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

test("atomizes every joint and tool maximum speed by software mode and printed page", () => {
  const { atoms } = atomizeParol6Claims(pkg);
  const speeds = atoms.filter((atom) => atom.parentField === "Speed limits");
  assert.equal(speeds.length, 22);
  const expected = [
    ["joint_1_python_api_max_speed", 132, "°/s", /Joint 1; Python API maximum speed; PDF p\.54/],
    ["joint_1_commander_max_speed", 57, "°/s", /Joint 1; Commander maximum speed; PDF p\.54/],
    ["joint_2_python_api_max_speed", 70, "°/s", /Joint 2; Python API maximum speed; PDF p\.54/],
    ["joint_2_commander_max_speed", 51, "°/s", /Joint 2; Commander maximum speed; PDF p\.54/],
    ["joint_3_python_api_max_speed", 99, "°/s", /Joint 3; Python API maximum speed; PDF p\.54/],
    ["joint_3_commander_max_speed", 62, "°/s", /Joint 3; Commander maximum speed; PDF p\.54/],
    ["joint_4_python_api_max_speed", 141, "°/s", /Joint 4; Python API maximum speed; PDF p\.55/],
    ["joint_4_commander_max_speed", 309, "°/s", /Joint 4; Commander maximum speed; PDF p\.55/],
    ["joint_5_python_api_max_speed", 141, "°/s", /Joint 5; Python API maximum speed; PDF p\.55/],
    ["joint_5_commander_max_speed", 309, "°/s", /Joint 5; Commander maximum speed; PDF p\.55/],
    ["joint_6_python_api_max_speed", 152, "°/s", /Joint 6; Python API maximum speed; PDF p\.55/],
    ["joint_6_commander_max_speed", 124, "°/s", /Joint 6; Commander maximum speed; PDF p\.55/],
    ["tool_linear_api_speed", 200, "mm/s", /Tool linear; Python API maximum speed; PDF p\.55/],
    ["tool_linear_commander_speed", 60, "mm/s", /Tool linear; Commander maximum speed; PDF p\.55/],
    ["tool_angular_api_speed", 100, "°/s", /Tool angular; Python API maximum speed; PDF p\.55/],
    ["tool_angular_commander_speed", 25, "°/s", /Tool angular; Commander maximum speed; PDF p\.55/],
  ];
  for (const [specification, value, unit, qualifier] of expected) {
    const atom = speeds.find((item) => item.specification === specification);
    assert.ok(atom, `missing ${specification}`);
    assert.equal(atom.value, value);
    assert.equal(atom.unit, unit);
    assert.match(atom.qualifier, qualifier);
  }
  assert.equal(speeds.some((atom) => atom.value === null), false);
});

test("fails closed if the package is not the canonical 21-claim input", () => {
  assert.throws(() => atomizeParol6Claims({ extraction: { claims: [] } }), /canonical 21-claim package/);
});
