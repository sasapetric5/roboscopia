import test from "node:test";
import assert from "node:assert/strict";
import { buildProcessWorkflowSvg } from "../adapters/process-workflow-svg.mjs";

const workflow = {
  title: "Documented machining workflow",
  description: "Example process sequence from a supplied procedure.",
  steps: [
    { id: "setup", label: "Prepare workholding", sourceId: "src-procedure-1", verificationStatus: "source_linked_unverified" },
    { id: "machine", label: "Run machining cycle", sourceId: "src-procedure-1", verificationStatus: "source_linked_unverified" },
    { id: "inspect", label: "Inspect finished part", sourceId: "src-procedure-1", verificationStatus: "source_linked_unverified" }
  ],
  transitions: [
    { from: "setup", to: "machine", label: "procedure step 2" },
    { from: "machine", to: "inspect", label: "procedure step 3" }
  ]
};

test("renders only explicitly supplied process steps and transitions", () => {
  const svg = buildProcessWorkflowSvg(workflow);
  assert.match(svg, /Documented machining workflow/);
  assert.match(svg, /Prepare workholding/);
  assert.match(svg, /Run machining cycle/);
  assert.match(svg, /Inspect finished part/);
  assert.match(svg, /procedure step 2/);
  assert.match(svg, /source_linked_unverified · src-procedure-1/);
  assert.equal((svg.match(/class="edge"/g) || []).length, 2);
});

test("does not invent transitions when none are supplied", () => {
  const svg = buildProcessWorkflowSvg({ steps: workflow.steps, transitions: [] });
  assert.doesNotMatch(svg, /class="edge"/);
});

test("rejects malformed steps and transitions referencing unknown ids", () => {
  assert.throws(() => buildProcessWorkflowSvg({ steps: [], transitions: [] }), /1-40 nodes/);
  assert.throws(() => buildProcessWorkflowSvg({
    steps: [{ id: "a", label: "A" }],
    transitions: [{ from: "a", to: "missing" }]
  }), /existing node ids/);
  assert.throws(() => buildProcessWorkflowSvg({
    steps: [{ id: "a" }],
    transitions: []
  }), /string id and label/);
});

test("escapes untrusted workflow text and preserves source status", () => {
  const svg = buildProcessWorkflowSvg({
    steps: [{ id: "a", label: "<script>alert(1)</script>", sourceId: "src&1", verificationStatus: "unverified" }],
    transitions: []
  });
  assert.match(svg, /&lt;script&gt;/);
  assert.match(svg, /src&amp;1/);
  assert.doesNotMatch(svg, /<script>/);
});

test("inherits graph bounds and rejects oversized workflows", () => {
  const steps = Array.from({ length: 41 }, (_, index) => ({ id: String(index), label: "Step " + index }));
  assert.throws(() => buildProcessWorkflowSvg({ steps, transitions: [] }), /1-40 nodes/);
});
