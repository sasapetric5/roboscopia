import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { auditComponentsIntelligenceIntegration } from "../scripts/components-intelligence-integration-audit.mjs";

const robots = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
const cnc = JSON.parse(await readFile(new URL("../data/cnc.json", import.meta.url), "utf8"));
const clone = value => structuredClone(value);

test("canonical robot model and source references resolve without mutation", () => {
  const input = clone(robots);
  const before = JSON.stringify(input);
  const report = auditComponentsIntelligenceIntegration({ robotDatabase: input, cncDatabase: cnc });
  assert.equal(report.status, "review_required", JSON.stringify(report.issues, null, 2));
  assert.ok(report.issues.some(issue => issue.code === "NO_COMPONENT_CANDIDATES"));
  assert.equal(report.canonicalRobotModels, robots.records.length);
  assert.equal(report.canonicalSources, 23);
  assert.equal(report.componentCandidates, 0);
  assert.equal(report.cncCanonicalStatus, "provided");
  assert.equal(report.canonicalCncModels, 3);
  assert.equal(report.readOnly, true);
  assert.equal(report.catalogMutation, false);
  assert.equal(report.automaticApproval, false);
  assert.equal(JSON.stringify(input), before);
});

test("valid documented component resolves existing robot and source IDs", () => {
  const report = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    componentManifest: { components: [{
      id: "fixture-gripper-01",
      modelRef: { domain: "robot", modelId: "ur5e" },
      sourceIds: ["src-0006"]
    }] }
  });
  assert.equal(report.counts.error, 0, JSON.stringify(report.issues, null, 2));
  assert.equal(report.componentCandidates, 1);
});

test("unknown robot model and source IDs fail closed", () => {
  const report = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    componentManifest: { components: [{
      id: "fixture-unknown",
      modelRef: { domain: "robot", modelId: "not-a-model" },
      sourceIds: ["src-9999"]
    }] }
  });
  assert.ok(report.issues.some(issue => issue.code === "UNKNOWN_ROBOT_MODEL_REFERENCE"));
  assert.ok(report.issues.some(issue => issue.code === "UNKNOWN_COMPONENT_SOURCE"));
  assert.equal(report.status, "blocked");
});

test("CNC reference resolves against canonical CNC model IDs", () => {
  const report = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    cncDatabase: cnc,
    componentManifest: { components: [{
      id: "fixture-cnc-tool",
      modelRef: { domain: "cnc", modelId: "okuma-mu-s600v" },
      sourceIds: ["src-0006"]
    }] }
  });
  assert.equal(report.counts.error, 0, JSON.stringify(report.issues, null, 2));
  assert.equal(report.cncReferences, 1);
  assert.equal(report.cncCanonicalStatus, "provided");
});

test("sample/demo component and example.com source are rejected", () => {
  const report = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    componentManifest: { components: [{
      id: "demo-only",
      _sample: true,
      modelRef: { domain: "robot", modelId: "spot" },
      sourceIds: ["src-0001"],
      sourceUrls: ["https://example.com/demo"]
    }] }
  });
  assert.ok(report.issues.some(issue => issue.code === "SAMPLE_COMPONENT_IN_PRODUCTION"));
  assert.ok(report.issues.some(issue => issue.code === "PLACEHOLDER_COMPONENT_SOURCE"));
  assert.equal(report.status, "blocked");
});

test("unknown source references inside canonical robot specifications are rejected", () => {
  const changed = clone(robots);
  changed.records[0].specifications[0].sourceId = "src-9999";
  const report = auditComponentsIntelligenceIntegration({ robotDatabase: changed });
  assert.ok(report.issues.some(issue => issue.code === "UNKNOWN_ROBOT_SPEC_SOURCE"));
});

test("component manifest shape is mandatory and strict", () => {
  const report = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    componentManifest: { items: [] }
  });
  assert.ok(report.issues.some(issue => issue.code === "INVALID_COMPONENT_MANIFEST"));
  assert.equal(report.status, "blocked");
});

test("empty component manifest is review required rather than a false pass", () => {
  const report = auditComponentsIntelligenceIntegration({ robotDatabase: robots, componentManifest: { components: [] } });
  assert.equal(report.status, "review_required");
  assert.equal(report.counts.warning, 1);
  assert.ok(report.issues.some(issue => issue.code === "NO_COMPONENT_CANDIDATES"));
});

test("unknown CNC model IDs fail closed against the canonical CNC database", () => {
  const report = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    cncDatabase: cnc,
    componentManifest: { components: [{
      id: "fixture-unknown-cnc",
      modelRef: { domain: "cnc", modelId: "unknown-cnc" },
      sourceIds: ["src-0022"]
    }] }
  });
  assert.ok(report.issues.some(issue => issue.code === "UNKNOWN_CNC_MODEL_REFERENCE"));
  assert.equal(report.status, "blocked");
});

test("Mazak CV5-500 resolves as a canonical five-axis CNC model", () => {
  const report = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    cncDatabase: cnc,
    componentManifest: { components: [{
      id: "fixture-mazak-tooling",
      modelRef: { domain: "cnc", modelId: "mazak-cv5-500" },
      sourceIds: ["src-0023"]
    }] }
  });
  assert.equal(report.counts.error, 0, JSON.stringify(report.issues, null, 2));
  assert.equal(report.cncReferences, 1);
});
