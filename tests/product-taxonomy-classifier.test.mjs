import test from "node:test";
import assert from "node:assert/strict";
import { classifyProductTaxonomy, getProductTaxonomy } from "../scripts/product-taxonomy-classifier.mjs";

const classify = title => classifyProductTaxonomy({ title });

test("recognizes COBOT as a collaborative robot, not a CNC machine", () => {
  const result = classify("Industrial COBOT");
  assert.equal(result.status, "classified");
  assert.deepEqual(result.categories.map(item => item.id), ["robotics.collaborative_robot"]);
  assert.deepEqual(result.domains, ["robotics"]);
});

test("recognizes Serbian and English collaborative robot aliases", () => {
  assert.equal(classify("Kolaborativni robot").categories[0].category, "collaborative_robot");
  assert.equal(classify("Collaborative Robots").categories[0].category, "collaborative_robot");
});

test("recognizes Milling as CNC milling", () => {
  const result = classify("Milling");
  assert.equal(result.status, "classified");
  assert.deepEqual(result.categories.map(item => item.id), ["cnc.milling"]);
});

test("recognizes five-axis machining independently", () => {
  const result = classify("5 Axis Machining Center");
  assert.deepEqual(result.categories.map(item => item.id), ["cnc.five_axis_machining"]);
});

test("allows one CNC machine to belong to both milling and five-axis categories", () => {
  const result = classify("5-axis CNC milling machine");
  assert.equal(result.status, "classified");
  assert.deepEqual(result.categories.map(item => item.id), ["cnc.milling", "cnc.five_axis_machining"]);
  assert.deepEqual(result.domains, ["cnc"]);
});

test("recognizes component and accessory categories separately", () => {
  assert.equal(classify("Robot gripper spare part").categories[0].category, "robot_components");
  assert.equal(classify("CNC spindle component").categories[0].category, "cnc_components");
  assert.equal(classify("CNC accessories").categories[0].category, "industrial_accessories");
});

test("classifies robot and CNC component families without guessing generic parts", () => {
  const gripper = classify("Industrial robot gripper");
  assert.ok(gripper.categories.some(item => item.id === "components.robot_components"));
  assert.ok(gripper.categories.some(item => item.id === "components.robot_grippers_end_effectors"));
  assert.ok(classify("Harmonic drive robot reducer").categories.some(item => item.id === "components.robot_reducers_gearboxes"));
  assert.ok(classify("Robot joint encoder").categories.some(item => item.id === "components.robot_sensors_encoders"));
  assert.ok(classify("CNC spindle assembly").categories.some(item => item.id === "components.cnc_spindles"));
  assert.ok(classify("CNC controller drive").categories.some(item => item.id === "components.cnc_controllers_drives"));
  assert.ok(classify("CNC cutting tool holder").categories.some(item => item.id === "equipment.cnc_tooling_workholding"));
  assert.equal(classify("Servo motor").status, "review_required");
});

test("routes unknown and cross-domain matches to review", () => {
  assert.equal(classify("Industrial equipment").status, "review_required");
  assert.deepEqual(classify("Cobot CNC spindle").reviewReasons, ["multiple_product_domains_detected"]);
});

test("normalizes diacritics and punctuation without loose substring matches", () => {
  assert.equal(classify("Delovi CNC mašine").categories[0].category, "cnc_components");
  assert.equal(classify("robotics").status, "review_required");
});

test("classification never grants publication or catalog mutation", () => {
  const result = classify("5-axis milling machine");
  assert.equal(result.publicationEligible, false);
  assert.equal(result.catalogMutationAllowed, false);
});

test("every registered taxonomy alias resolves to its declared category", () => {
  for (const entry of getProductTaxonomy()) {
    for (const alias of entry.aliases) {
      const result = classify(alias);
      assert.ok(["classified", "review_required"].includes(result.status),
        `alias should produce a supported classification status: ${entry.id} / ${alias}`);
      assert.ok(result.categories.some(item => item.id === entry.id),
        `alias should resolve to ${entry.id}: ${alias}`);
    }
  }
});

test("taxonomy IDs are unique and aliases are non-empty", () => {
  const taxonomy = getProductTaxonomy();
  assert.equal(new Set(taxonomy.map(item => item.id)).size, taxonomy.length);
  assert.ok(taxonomy.every(item => item.aliases.length > 0));
});

test("exposes central registry classifications without breaking legacy category IDs", () => {
  const result = classifyProductTaxonomy({ title: "5-axis CNC milling machine" });
  assert.equal(result.taxonomyVersion, "2.0.0");
  assert.equal(result.registrySchemaVersion, "1.0.0");
  assert.deepEqual(result.categories.map(item => item.id), ["cnc.milling", "cnc.five_axis_machining"]);
  assert.ok(result.taxonomyClassifications.some(item => item.id === "cnc.milling"));
  assert.ok(result.taxonomyClassifications.some(item => item.id === "process.milling"));
  assert.ok(result.taxonomyClassifications.some(item => item.id === "axis_configuration.5"));
  assert.ok(result.taxonomyClassifications.every(item => item.names.sr && item.names.en && item.sourceRefs.length));
});

test("central registry returns independent product, process and axis classifications", () => {
  const result = classifyProductTaxonomy({ title: "5-axis CNC milling machine" });
  const byId = new Map(result.taxonomyClassifications.map(item => [item.id, item]));
  assert.equal(byId.get("cnc.milling").axis, "product_type");
  assert.equal(byId.get("process.milling").axis, "machining_process");
  assert.equal(byId.get("axis_configuration.5").axis, "axis_configuration");
});

test("registry matches never establish technical verification or publication permission", () => {
  const result = classifyProductTaxonomy({ title: "Industrial articulated robot" });
  assert.equal(result.publicationEligible, false);
  assert.equal(result.catalogMutationAllowed, false);
  assert.ok(result.taxonomyClassifications.length > 0);
});
