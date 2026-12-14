import test from "node:test";
import assert from "node:assert/strict";
import { buildKinematicChainSvg, evaluateDigitalTwinReadiness } from "../adapters/kinematic-readiness.mjs";

const joint = (id, index) => ({
  id, type: index % 2 ? "revolute" : "prismatic", coordinateFrame: `frame-${index}`,
  sourceId: `src-${index}`, evidenceRef: `evidence-${index}`, verificationStatus: "verified",
});
const valid = {
  configurationId: "robot-cfg-1",
  validatedGeometry: {
    validationStatus: "validated", sha256: "a".repeat(64), sourceId: "cad-src",
    evidenceRef: "cad-evidence", rights: { decisionRef: "rights-1", permissions: { PUBLIC_DISPLAY: true } },
  },
  kinematicModel: {
    validationStatus: "validated", modelVersion: "1.0.0", evidenceRef: "kin-evidence",
    configurationId: "robot-cfg-1", axisCount: 2, joints: [joint("base", 0), joint("elbow", 1)],
  },
  simulationAssumptions: [{ id: "rigid-links", description: "Links treated as rigid", impact: "No elastic deformation represented" }],
};

test("digital-twin readiness is fail-closed until geometry, kinematics, rights and assumptions are validated", () => {
  const result = evaluateDigitalTwinReadiness({});
  assert.equal(result.ready, false);
  assert.ok(result.blockers.includes("VALIDATED_GEOMETRY_MISSING"));
  assert.ok(result.blockers.includes("KINEMATIC_MODEL_MISSING"));
  assert.ok(result.blockers.includes("SIMULATION_ASSUMPTIONS_MISSING"));
});

test("complete configuration-bound evidence reaches ready-for-review, never publication approval", () => {
  const result = evaluateDigitalTwinReadiness(valid);
  assert.equal(result.ready, true);
  assert.equal(result.status, "ready_for_review");
  assert.equal(result.publicationAllowed, false);
  assert.equal(result.axisCount, 2);
});

test("mismatched configuration, unverified joint, missing rights and geometry hash block readiness", () => {
  const invalid = structuredClone(valid);
  invalid.kinematicModel.configurationId = "other-config";
  invalid.kinematicModel.joints[1].verificationStatus = "source_linked_unverified";
  invalid.validatedGeometry.rights.permissions.PUBLIC_DISPLAY = false;
  invalid.validatedGeometry.sha256 = "not-a-hash";
  const result = evaluateDigitalTwinReadiness(invalid);
  assert.ok(result.blockers.includes("KINEMATIC_CONFIGURATION_MISMATCH"));
  assert.ok(result.blockers.includes("JOINT_2_NOT_VERIFIED"));
  assert.ok(result.blockers.includes("GEOMETRY_PUBLIC_DISPLAY_RIGHTS_NOT_CONFIRMED"));
  assert.ok(result.blockers.includes("GEOMETRY_SHA256_INVALID"));
});

test("kinematic SVG requires verified source-backed joints and labels the diagram schematic", () => {
  const svg = buildKinematicChainSvg({
    configurationId: valid.configurationId, axisCount: 2, joints: valid.kinematicModel.joints,
  });
  assert.match(svg, /SCHEMATIC — NOT TO SCALE/);
  assert.match(svg, /Source: src-0/);
  assert.match(svg, /NOT A DIGITAL TWIN/);
  assert.throws(() => buildKinematicChainSvg({
    configurationId: valid.configurationId, axisCount: 2,
    joints: [joint("base", 0), { ...joint("elbow", 1), verificationStatus: "source_linked_unverified" }],
  }), /JOINT_2_NOT_VERIFIED/);
});


test("registered Visual Intelligence renderer exposes the verified kinematic chain", async () => {
  const { createRoboscopiaVisualRenderers } = await import("../adapters/roboscopia-visual-renderers.mjs");
  const renderer = createRoboscopiaVisualRenderers()["kinematic-structure"];
  assert.equal(typeof renderer, "function");
  const output = renderer({ data: { kinematicModel: {
    configurationId: valid.configurationId, axisCount: 2, joints: valid.kinematicModel.joints,
  }}});
  assert.equal(output.contentType, "image/svg+xml");
  assert.match(output.content, /Kinematic chain/);
});
