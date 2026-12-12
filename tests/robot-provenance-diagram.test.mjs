import test from "node:test";
import assert from "node:assert/strict";
import { buildRobotProvenanceDiagram } from "../adapters/robot-provenance-diagram.mjs";

test("builds a provenance graph only from explicit manufacturer, model and registered source fields", () => {
  const graph = buildRobotProvenanceDiagram({
    manufacturer: "Maker A",
    model: "Robot A",
    sources: [
      { label: "Manual", url: "https://example.com/manual.pdf" },
      { label: "Product page", url: "https://example.com/robot" },
      { label: "Unsafe URL", url: "javascript:alert(1)" }
    ]
  });
  assert.equal(graph.nodes.length, 3);
  assert.equal(graph.nodes[0].label, "Maker A");
  assert.equal(graph.nodes[1].label, "Robot A");
  assert.equal(graph.nodes[2].label, "2 registered source references");
  assert.equal(graph.nodes[2].status, "provenance only · unverified");
  assert.deepEqual(graph.edges.map(edge => [edge.from, edge.to]), [
    ["manufacturer", "model"], ["model", "sources"]
  ]);
});

test("does not build a provenance graph without registered HTTPS source references", () => {
  assert.equal(buildRobotProvenanceDiagram({ manufacturer: "Maker", model: "Robot", sources: [] }), null);
  assert.equal(buildRobotProvenanceDiagram({ manufacturer: "Maker", model: "Robot", sources: [{ url: "http://example.com" }] }), null);
});

test("does not invent missing manufacturer or model identity", () => {
  assert.equal(buildRobotProvenanceDiagram({ model: "Robot", sources: [{ url: "https://example.com" }] }), null);
  assert.equal(buildRobotProvenanceDiagram({ manufacturer: "Maker", sources: [{ url: "https://example.com" }] }), null);
  assert.equal(buildRobotProvenanceDiagram(null), null);
});
