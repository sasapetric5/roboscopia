import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildProcessWorkflowSvg } from "../adapters/process-workflow-svg.mjs";

const workflow = JSON.parse(await readFile(new URL("../data/cnc-process-workflows.json", import.meta.url), "utf8"));

test("workflow example is explicitly illustrative and not a production route", () => {
  assert.equal(workflow.status, "illustrative_only");
  assert.match(workflow.disclaimer, /not a real machine-specific manufacturing process/i);
  assert.equal(workflow.sources.length, 0);
  assert.ok(workflow.title_sr);
  assert.ok(workflow.steps.every((step) => step.verificationStatus === "illustrative_only" && step.label_sr && step.description_sr));
  assert.ok(workflow.steps.every((step) => step.label_sr !== step.label));
});

test("every supplied transition references existing steps and renders without inference", () => {
  const ids = new Set(workflow.steps.map((step) => step.id));
  assert.ok(workflow.transitions.every((edge) => ids.has(edge.from) && ids.has(edge.to)));
  const svg = buildProcessWorkflowSvg(workflow);
  assert.match(svg, /Illustrative CNC planning lifecycle/);
  assert.match(svg, /No process sequence or machining parameters are inferred/);
  assert.equal((svg.match(/<g id="transition-/g) ?? []).length, workflow.transitions.length);
});

test("source-backed entries require a source identifier and preserve status", () => {
  const sourceBacked = {
    title: "Source-backed test",
    steps: [{ id: "one", label: "Documented stage", sourceId: "src-test", verificationStatus: "source_linked_unverified" }],
    transitions: []
  };
  const svg = buildProcessWorkflowSvg(sourceBacked);
  assert.match(svg, /Source: src-test/);
  assert.match(svg, /Source-linked · unverified/);
  assert.throws(() => buildProcessWorkflowSvg({
    ...sourceBacked,
    steps: [{ id: "one", label: "Documented stage", verificationStatus: "source_linked_unverified" }]
  }), /sourceId/);
});

test("workflow example does not invent machine-specific cutting parameters", () => {
  const serialized = JSON.stringify(workflow).toLowerCase();
  for (const term of ["feed rate", "cutting speed", "depth of cut", "toolpath", "rpm"]) {
    assert.equal(serialized.includes(term), false, term + " must not be fabricated");
  }
});
