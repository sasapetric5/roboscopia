import test from "node:test";
import assert from "node:assert/strict";
import { loadRoboscopiaVisualIntelligenceEngine } from "../adapters/roboscopia-visual-intelligence.mjs";

test("factory loads the canonical registry and composes the built-in renderers", async () => {
  const engine = await loadRoboscopiaVisualIntelligenceEngine();
  const data = {
    id: "robot-pilot", model: "Pilot robot", configurationId: "cfg-1",
    publicationRights: { decisionRef: "rights-pilot-1", permissions: { PUBLIC_DISPLAY: true } },
    specifications: [{ name: "Payload", value: 14, unit: "kg", sourceId: "source-1", provenance: { verificationStatus: "source_linked_unverified" } }],
  };
  const selection = engine.select({ objectType: "robot", data });
  assert.equal(selection.ok, true);
  assert.equal(selection.presentations.find(item => item.id === "technical-specification").status, "renderer_available");
  const output = await engine.render({ selection, presentationTypeId: "technical-specification", data });
  assert.equal(output.ok, true);
  assert.match(output.artifact.content, /Pilot robot/);
});
