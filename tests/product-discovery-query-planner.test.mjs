import test from "node:test";
import assert from "node:assert/strict";
import { planProductDiscoveryQueries, getProductDiscoveryTargets } from "../scripts/product-discovery-query-planner.mjs";

test("plans discovery queries across robotics, CNC, components and equipment", () => {
  const result = planProductDiscoveryQueries();
  const domains = new Set(result.queries.map(item => item.domain));
  assert.deepEqual([...domains].sort(), ["cnc", "components", "equipment", "robotics"]);
  assert.ok(result.queries.some(item => item.categoryId === "robotics.humanoid"));
  assert.ok(result.queries.some(item => item.categoryId === "cnc.five_axis_machining"));
  assert.ok(result.queries.some(item => item.categoryId === "components.robot_grippers_end_effectors"));
  assert.ok(result.queries.some(item => item.categoryId === "equipment.cnc_tooling_workholding"));
  assert.equal(result.status, "planned");
});

test("uses manufacturer, model and part number only when explicitly supplied", () => {
  const plain = planProductDiscoveryQueries({ categories: ["components.robot_grippers_end_effectors"] });
  const hinted = planProductDiscoveryQueries({
    categories: ["components.robot_grippers_end_effectors"],
    manufacturer: "Example Robotics",
    model: "RG-20",
    partNumber: "PN-001"
  });
  assert.ok(plain.queries[0].queries.every(query => !query.includes("Example Robotics") && !query.includes("RG-20")));
  assert.ok(hinted.queries[0].queries.every(query => query.startsWith("Example Robotics RG-20 PN-001 ")));
  assert.deepEqual(hinted.hintsUsed, { manufacturer: "Example Robotics", model: "RG-20", partNumber: "PN-001" });
});

test("supports Serbian and bilingual query generation", () => {
  const sr = planProductDiscoveryQueries({ categories: ["robotics.humanoid"], locale: "sr" });
  const both = planProductDiscoveryQueries({ categories: ["robotics.humanoid"], locale: "both" });
  assert.ok(sr.queries[0].queries.some(query => query.includes("humanoidni roboti")));
  assert.ok(both.queries[0].queries.some(query => query.includes("humanoid robot")));
  assert.ok(both.queries[0].queries.some(query => query.includes("humanoidni roboti")));
});

test("unknown taxonomy IDs are surfaced for review, not guessed", () => {
  const result = planProductDiscoveryQueries({ categories: ["robotics.humanoid", "unknown.category"] });
  assert.equal(result.status, "review_required");
  assert.deepEqual(result.unknownCategories, ["unknown.category"]);
  assert.equal(result.queries.length, 1);
});

test("rejects invalid hints and query limits", () => {
  assert.throws(() => planProductDiscoveryQueries({ manufacturer: "Bad\\nHint" }), /INVALID_DISCOVERY_MANUFACTURER/);
  assert.throws(() => planProductDiscoveryQueries({ model: "x".repeat(121) }), /INVALID_DISCOVERY_MODEL/);
  assert.throws(() => planProductDiscoveryQueries({ maxQueriesPerCategory: 6 }), /INVALID_DISCOVERY_QUERY_LIMIT/);
  assert.throws(() => planProductDiscoveryQueries({ locale: "de" }), /INVALID_DISCOVERY_LOCALE/);
});

test("planner has no crawler, rights, evidence, publication or catalogue side effects", () => {
  const result = planProductDiscoveryQueries();
  assert.deepEqual(result.sideEffects, {
    networkRequestsPerformed: false,
    crawlerStarted: false,
    rightsChecked: false,
    evidenceVerified: false,
    publicationApproved: false,
    catalogMutationAllowed: false
  });
});

test("discovery targets have unique IDs", () => {
  const targets = getProductDiscoveryTargets();
  assert.equal(new Set(targets.map(item => item.id)).size, targets.length);
});
