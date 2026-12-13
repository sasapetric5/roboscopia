import test from "node:test";
import assert from "node:assert/strict";
import { createRoboscopiaVisualRenderers } from "../adapters/roboscopia-visual-renderers.mjs";

test("technical specification renderer escapes labels and retains verification and source", () => {
  const renderers = createRoboscopiaVisualRenderers();
  const result = renderers["technical-specification"]({ data: {
    model: "Robot <A>", configurationId: "cfg-1",
    specifications: [{ name: "Payload <max>", value: 14, unit: "kg", sourceId: "src-1", provenance: { verificationStatus: "source_linked_unverified" } }],
  }});
  assert.match(result.content, /Robot &lt;A&gt;/);
  assert.match(result.content, /source_linked_unverified/);
  assert.match(result.content, /src-1/);
  assert.doesNotMatch(result.content, /<Payload/);
});

test("system architecture renderer requires an explicit graph and emits SVG", () => {
  const renderers = createRoboscopiaVisualRenderers();
  const result = renderers["system-architecture"]({ data: {
    systemGraph: { nodes: [{ id: "controller", label: "Controller" }], edges: [] },
  }});
  assert.equal(result.contentType, "image/svg+xml");
  assert.match(result.content, /<svg/);
  assert.throws(() => renderers["system-architecture"]({ data: {} }), /documented graph/);
});

test("process workflow renderer delegates to the existing provenance-aware workflow adapter", () => {
  const renderers = createRoboscopiaVisualRenderers();
  const result = renderers["process-workflow"]({ data: {
    workflow: {
      title: "CNC process",
      steps: [{ id: "setup", label: "Setup", verificationStatus: "illustrative_only" }],
      transitions: [],
    },
  }});
  assert.equal(result.contentType, "image/svg+xml");
  assert.match(result.content, /CNC process/);
});
