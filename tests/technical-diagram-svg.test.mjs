import test from "node:test";
import assert from "node:assert/strict";
import { buildTechnicalDiagramSvg } from "../adapters/technical-diagram-svg.mjs";

const validGraph = {
  title: "Control architecture",
  description: "Signals from controller to actuator.",
  nodes: [
    { id: "controller", label: "Controller", status: "source_linked_unverified" },
    { id: "drive", label: "Servo drive", status: "documented" },
    { id: "motor", label: "Motor", status: "configuration_unspecified" }
  ],
  edges: [
    { from: "controller", to: "drive", label: "command" },
    { from: "drive", to: "motor" }
  ]
};

test("renders an accessible SVG diagram from explicit graph data", () => {
  const svg = buildTechnicalDiagramSvg(validGraph);
  assert.match(svg, /<svg xmlns=/);
  assert.match(svg, /aria-labelledby="diagram-title diagram-description"/);
  assert.match(svg, /Control architecture/);
  assert.match(svg, /Controller/);
  assert.match(svg, /source_linked_unverified/);
  assert.match(svg, /marker-end="url\(#arrow\)"/);
});

test("escapes XML in titles, labels, statuses and edge labels", () => {
  const svg = buildTechnicalDiagramSvg({
    title: "<script>alert(1)</script>",
    nodes: [
      { id: "a", label: "<img src=x onerror=alert(1)>", status: "A&B" },
      { id: "b", label: "B" }
    ],
    edges: [{ from: "a", to: "b", label: "x < y" }]
  });
  assert.match(svg, /&lt;script&gt;/);
  assert.match(svg, /&lt;img src=x onerror=alert\\(1\\)&gt;/);
  assert.match(svg, /A&amp;B/);
  assert.match(svg, /x &lt; y/);
  assert.doesNotMatch(svg, /<script>|<img /);
});

test("rejects malformed graph structures and duplicate node identifiers", () => {
  assert.throws(() => buildTechnicalDiagramSvg(null), /nodes and edges arrays/);
  assert.throws(() => buildTechnicalDiagramSvg({ nodes: [], edges: [] }), /1-40 nodes/);
  assert.throws(() => buildTechnicalDiagramSvg({
    nodes: [{ id: "a", label: "A" }, { id: "a", label: "Duplicate" }],
    edges: []
  }), /unique non-empty string id/);
  assert.throws(() => buildTechnicalDiagramSvg({
    nodes: [{ id: "a", label: "A" }],
    edges: [{ from: "a", to: "missing" }]
  }), /existing node ids/);
});

test("enforces bounded graph sizes and safe layout dimensions", () => {
  const tooManyNodes = Array.from({ length: 41 }, (_, i) => ({ id: String(i), label: `Node ${i}` }));
  assert.throws(() => buildTechnicalDiagramSvg({ nodes: tooManyNodes, edges: [] }), /1-40 nodes/);
  assert.throws(() => buildTechnicalDiagramSvg({
    nodes: [{ id: "a", label: "A" }],
    edges: Array.from({ length: 81 }, () => ({ from: "a", to: "a" }))
  }), /more than 80 edges/);
  const svg = buildTechnicalDiagramSvg(validGraph, { width: -10, columns: 0, nodeWidth: Number.NaN });
  assert.match(svg, /viewBox="0 0 960 /);
  assert.match(svg, /width="220"/);
});

test("preserves input node order and does not infer missing nodes or edges", () => {
  const svg = buildTechnicalDiagramSvg({
    nodes: [{ id: "z", label: "First" }, { id: "a", label: "Second" }],
    edges: []
  });
  assert.ok(svg.indexOf("First") < svg.indexOf("Second"));
  assert.doesNotMatch(svg, /<path class="edge"/);
});
