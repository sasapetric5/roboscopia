import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const registry = JSON.parse(await readFile(
  new URL("../taxonomy/industry-classification-registry.json", import.meta.url),
  "utf8"
));

test("central taxonomy registry has a version and explicit classification policy", () => {
  assert.equal(registry.taxonomyVersion, "2.0.0");
  assert.equal(registry.policy.multiLabel, true);
  assert.equal(registry.policy.unknownStatus, "review_required");
  assert.equal(registry.policy.categoryIsNotEvidence, true);
  assert.equal(registry.policy.categoryDoesNotProveSpecification, true);
  assert.equal(registry.policy.categoryDoesNotProveCertification, true);
});

test("every category has a stable ID, bilingual names, aliases, parent and source", () => {
  const ids = new Set(registry.categories.map(item => item.id));
  const sourceIds = new Set(registry.sources.map(item => item.id));
  assert.equal(ids.size, registry.categories.length, "category IDs must be unique");
  for (const item of registry.categories) {
    assert.ok(item.id && /^[a-z0-9]+(?:[._][a-z0-9]+)*$/.test(item.id), `invalid stable ID: ${item.id}`);
    assert.ok(item.names?.sr && item.names?.en, `missing bilingual name: ${item.id}`);
    assert.ok(Array.isArray(item.aliases) && item.aliases.length > 0, `missing aliases: ${item.id}`);
    assert.ok(item.axis, `missing classification axis: ${item.id}`);
    assert.ok(Array.isArray(item.sourceRefs) && item.sourceRefs.length > 0, `missing source: ${item.id}`);
    assert.ok(item.sourceRefs.every(id => sourceIds.has(id)), `unknown source reference: ${item.id}`);
    if (item.parentId !== null) assert.ok(ids.has(item.parentId), `missing parent: ${item.id} -> ${item.parentId}`);
  }
});

test("taxonomy parent graph is acyclic", () => {
  const byId = new Map(registry.categories.map(item => [item.id, item]));
  for (const item of registry.categories) {
    const seen = new Set([item.id]);
    let parentId = item.parentId;
    while (parentId !== null) {
      assert.ok(!seen.has(parentId), `cycle detected at ${item.id}`);
      seen.add(parentId);
      parentId = byId.get(parentId).parentId;
    }
  }
});

test("machine type, machining process and axis configuration are distinct axes", () => {
  const byId = new Map(registry.categories.map(item => [item.id, item]));
  assert.equal(byId.get("cnc.milling").axis, "product_type");
  assert.equal(byId.get("process.milling").axis, "machining_process");
  assert.equal(byId.get("axis_configuration.5").axis, "axis_configuration");
  assert.notEqual(byId.get("cnc.milling").id, byId.get("process.milling").id);
});

test("robotics and CNC taxonomy cover principal industrial families", () => {
  const ids = new Set(registry.categories.map(item => item.id));
  for (const id of [
    "robotics.industrial.articulated", "robotics.industrial.scara",
    "robotics.industrial.cartesian", "robotics.industrial.parallel",
    "robotics.mobile.amr", "robotics.mobile.agv", "robotics.mobile.quadruped",
    "robotics.humanoid", "cnc.milling", "cnc.turning", "cnc.edm",
    "cnc.grinding", "cnc.laser", "cnc.waterjet", "cnc.additive",
    "components.robot.grippers", "components.cnc.spindles"
  ]) assert.ok(ids.has(id), `missing expected category: ${id}`);
});
