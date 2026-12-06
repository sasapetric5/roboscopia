import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createComponentsIntelligenceQueryService } from "../adapters/components-intelligence-query-service.mjs";

const robots = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
const cnc = JSON.parse(await readFile(new URL("../data/cnc.json", import.meta.url), "utf8"));
const clone = value => structuredClone(value);
const component = (overrides = {}) => ({
  componentId: "fixture-gripper",
  modelRef: { domain: "robot", modelId: "go2" },
  applicability: { scope: "configuration", configurationId: "air" },
  sourceIds: ["src-0003"],
  ...overrides
});

test("component records join Intelligence without changing canonical catalogs", async () => {
  const robotInput = clone(robots), cncInput = clone(cnc);
  const beforeRobots = JSON.stringify(robotInput), beforeCnc = JSON.stringify(cncInput);
  const service = createComponentsIntelligenceQueryService({
    robotDatabase: robotInput, cncDatabase: cncInput,
    componentManifest: { components: [component()] }
  });
  assert.equal(service.ok, true);
  const result = await service.compare({ modelIds: ["go2", "h1"] });
  assert.equal(result.ok, true);
  assert.equal(result.modelComponents.go2.length, 0,
    "configuration-specific component must not leak into a model-wide comparison");
  assert.equal(result.claimEvidence.go2[0].verificationStatus, "source_linked_unverified");
  assert.equal(result.claimEvidence.go2[0].sourceId, "src-0003");
  assert.equal(JSON.stringify(robotInput), beforeRobots);
  assert.equal(JSON.stringify(cncInput), beforeCnc);
});

test("exact configuration selection includes only its matching component", async () => {
  const service = createComponentsIntelligenceQueryService({
    robotDatabase: robots, cncDatabase: cnc,
    componentManifest: { components: [component()] }
  });
  const result = await service.compare({
    modelIds: ["go2", "h1"], configurationIds: { go2: "air" }
  });
  assert.equal(result.ok, true);
  assert.equal(result.modelComponents.go2.length, 1);
  assert.equal(result.modelComponents.go2[0].componentId, "fixture-gripper");
  assert.equal(result.modelComponents.go2[0].verificationStatus, "source_linked_unverified");
  assert.equal(result.modelComponents.go2[0].sources[0].id, "src-0003");
  assert.equal(result.modelComponents.go2[0].sources[0].rights, null,
    "absence of rights metadata must remain unknown, not be converted to permission");
});

test("direct component query rejects unknown or ambiguous configurations", () => {
  const service = createComponentsIntelligenceQueryService({
    robotDatabase: robots, cncDatabase: cnc,
    componentManifest: { components: [component()] }
  });
  const result = service.getApplicableComponents("go2", "not-real");
  assert.equal(result.ok, false);
  assert.equal(result.code, "UNKNOWN_OR_AMBIGUOUS_CONFIGURATION");
});

test("invalid configuration selection blocks the complete comparison", async () => {
  const service = createComponentsIntelligenceQueryService({
    robotDatabase: robots, cncDatabase: cnc,
    componentManifest: { components: [component()] }
  });
  const result = await service.compare({
    modelIds: ["go2", "h1"], configurationIds: { go2: "not-real" }
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "UNKNOWN_OR_AMBIGUOUS_CONFIGURATION");
});

test("CNC components join the same comparison bridge and retain shared source identity", async () => {
  const service = createComponentsIntelligenceQueryService({
    robotDatabase: robots, cncDatabase: cnc,
    componentManifest: { components: [{
      componentId: "fixture-cnc-tooling",
      modelRef: { domain: "cnc", modelId: "haas-vf-2ss" },
      applicability: { scope: "model" },
      sourceIds: ["src-0021"]
    }] }
  });
  const result = await service.compare({ modelIds: ["haas-vf-2ss", "okuma-mu-s600v"] });
  assert.equal(result.ok, true);
  assert.equal(result.modelComponents["haas-vf-2ss"][0].sources[0].id, "src-0021");
  assert.equal(result.claimEvidence["haas-vf-2ss"][0].verificationStatus, "source_linked_unverified");
});

test("invalid, sample, or placeholder component manifests fail closed", () => {
  const invalid = createComponentsIntelligenceQueryService({
    robotDatabase: robots, cncDatabase: cnc, componentManifest: { items: [] }
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, "COMPONENT_MANIFEST_REQUIRED");
  const sample = createComponentsIntelligenceQueryService({
    robotDatabase: robots, cncDatabase: cnc,
    componentManifest: { components: [component({ _sample: true })] }
  });
  assert.equal(sample.ok, false);
  assert.equal(sample.code, "COMPONENT_INTEGRATION_BLOCKED");
});

test("source linkage never grants processing or redistribution rights", async () => {
  const service = createComponentsIntelligenceQueryService({
    robotDatabase: robots, cncDatabase: cnc,
    componentManifest: { components: [{
      componentId: "spot-component",
      modelRef: { domain: "robot", modelId: "spot" },
      applicability: { scope: "model" },
      sourceIds: ["src-0001"]
    }] }
  });
  const result = await service.compare({ modelIds: ["spot", "go2"] });
  assert.equal(result.ok, true);
  const source = result.modelComponents.spot[0].sources[0];
  assert.equal(source.rights.processingPermitted, false);
  assert.equal(source.rights.automatedAccessPermitted, false);
  assert.equal(result.policy.rightsGrant, false);
});


test("model-wide components remain available while configuration components stay isolated", async () => {
  const service = createComponentsIntelligenceQueryService({
    robotDatabase: robots, cncDatabase: cnc,
    componentManifest: { components: [
      { componentId: "model-wide-sensor", modelRef: { domain: "robot", modelId: "go2" },
        applicability: { scope: "model" }, sourceIds: ["src-0003"] },
      component({ componentId: "air-only-payload" })
    ] }
  });
  const modelQuery = await service.compare({ modelIds: ["go2", "h1"] });
  assert.equal(modelQuery.ok, true);
  assert.deepEqual(modelQuery.modelComponents.go2.map(item => item.componentId), ["model-wide-sensor"]);
  const exactConfig = await service.compare({
    modelIds: ["go2", "h1"], configurationIds: { go2: "air" }
  });
  assert.deepEqual(exactConfig.modelComponents.go2.map(item => item.componentId),
    ["model-wide-sensor", "air-only-payload"]);
});

test("cross-domain comparison preserves each model's domain and claim provenance", async () => {
  const service = createComponentsIntelligenceQueryService({
    robotDatabase: robots, cncDatabase: cnc,
    componentManifest: { components: [
      { componentId: "go2-sensor", modelRef: { domain: "robot", modelId: "go2" },
        applicability: { scope: "model" }, sourceIds: ["src-0003"] },
      { componentId: "haas-tooling", modelRef: { domain: "cnc", modelId: "haas-vf-2ss" },
        applicability: { scope: "model" }, sourceIds: ["src-0021"] }
    ] }
  });
  const result = await service.compare({ modelIds: ["go2", "haas-vf-2ss"] });
  assert.equal(result.ok, true);
  assert.equal(result.modelComponents.go2[0].modelRef.domain, "robot");
  assert.equal(result.modelComponents["haas-vf-2ss"][0].modelRef.domain, "cnc");
  assert.equal(result.claimEvidence.go2.every(claim => claim.domain === "robot"), true);
  assert.equal(result.claimEvidence["haas-vf-2ss"].every(claim => claim.domain === "cnc"), true);
});


test("empty component manifest cannot be presented as a successful integration", () => {
  const service = createComponentsIntelligenceQueryService({
    robotDatabase: robots, cncDatabase: cnc, componentManifest: { components: [] }
  });
  assert.equal(service.ok, false);
  assert.equal(service.code, "COMPONENT_INTEGRATION_BLOCKED");
  assert.equal(service.audit.status, "review_required");
});
