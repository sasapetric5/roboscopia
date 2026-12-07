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
      componentId: "fixture-gripper-01",
      modelRef: { domain: "robot", modelId: "ur5e" },
      applicability: { scope: "model" },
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
      componentId: "fixture-unknown",
      modelRef: { domain: "robot", modelId: "not-a-model" },
      applicability: { scope: "model" },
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
      componentId: "fixture-cnc-tool",
      modelRef: { domain: "cnc", modelId: "okuma-mu-s600v" },
      applicability: { scope: "model" },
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
      componentId: "demo-only",
      _sample: true,
      modelRef: { domain: "robot", modelId: "spot" },
      applicability: { scope: "model" },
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
      componentId: "fixture-unknown-cnc",
      modelRef: { domain: "cnc", modelId: "unknown-cnc" },
      applicability: { scope: "model" },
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
      componentId: "fixture-mazak-tooling",
      modelRef: { domain: "cnc", modelId: "mazak-cv5-500" },
      applicability: { scope: "model" },
      sourceIds: ["src-0023"]
    }] }
  });
  assert.equal(report.counts.error, 0, JSON.stringify(report.issues, null, 2));
  assert.equal(report.cncReferences, 1);
});


test("componentId is mandatory and duplicate component identities are blocked", () => {
  const missing = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    componentManifest: { components: [{ id: "legacy-id", modelRef: { domain: "robot", modelId: "spot" }, applicability: { scope: "model" }, sourceIds: ["src-0001"] }] }
  });
  assert.ok(missing.issues.some(issue => issue.code === "MISSING_COMPONENT_ID"));
  const duplicate = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    componentManifest: { components: [
      { componentId: "same-part", modelRef: { domain: "robot", modelId: "spot" }, applicability: { scope: "model" }, sourceIds: ["src-0001"] },
      { componentId: "same-part", modelRef: { domain: "robot", modelId: "spot" }, applicability: { scope: "model" }, sourceIds: ["src-0001"] }
    ] }
  });
  assert.ok(duplicate.issues.some(issue => issue.code === "DUPLICATE_COMPONENT_ID"));
  assert.equal(duplicate.status, "blocked");
});

test("configuration-scoped component must resolve on the exact canonical robot model", () => {
  const valid = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    componentManifest: { components: [{
      componentId: "go2-air-payload",
      modelRef: { domain: "robot", modelId: "go2" },
      applicability: { scope: "configuration", configurationId: "air" },
      sourceIds: ["src-0006"]
    }] }
  });
  assert.equal(valid.counts.error, 0, JSON.stringify(valid.issues, null, 2));
  const invalid = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    componentManifest: { components: [{
      componentId: "go2-unknown-payload",
      modelRef: { domain: "robot", modelId: "go2" },
      applicability: { scope: "configuration", configurationId: "not-a-real-config" },
      sourceIds: ["src-0006"]
    }] }
  });
  assert.ok(invalid.issues.some(issue => issue.code === "UNKNOWN_APPLICABLE_CONFIGURATION"));
  assert.equal(invalid.status, "blocked");
});

test("configuration-scoped CNC component is blocked when canonical CNC model has no declared configurations", () => {
  const report = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    cncDatabase: cnc,
    componentManifest: { components: [{
      componentId: "haas-special-tooling",
      modelRef: { domain: "cnc", modelId: "haas-vf-2ss" },
      applicability: { scope: "configuration", configurationId: "high-speed-spindle" },
      sourceIds: ["src-0021"]
    }] }
  });
  assert.ok(report.issues.some(issue => issue.code === "UNKNOWN_APPLICABLE_CONFIGURATION"));
  assert.equal(report.status, "blocked");
});

test("component applicability is mandatory and cannot silently default to model-wide", () => {
  const report = auditComponentsIntelligenceIntegration({
    robotDatabase: robots,
    componentManifest: { components: [{
      componentId: "missing-scope",
      modelRef: { domain: "robot", modelId: "spot" },
      sourceIds: ["src-0001"]
    }] }
  });
  assert.ok(report.issues.some(issue => issue.code === "INVALID_COMPONENT_APPLICABILITY"));
  assert.equal(report.status, "blocked");
});
