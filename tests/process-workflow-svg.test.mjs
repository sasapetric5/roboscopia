import test from "node:test";
import assert from "node:assert/strict";
import { buildProcessWorkflowSvg } from "../adapters/process-workflow-svg.mjs";

const steps = [
  { id: "prep", label: "Setup & preparation", description: "Illustrative setup stage", verificationStatus: "illustrative_only" },
  { id: "cut", label: "Cutting operation", description: "No speeds, feeds, or toolpath specified", sourceId: "src-demo-1", verificationStatus: "source_linked_unverified" }
];

test("renders explicitly supplied steps and transitions with provenance", () => {
  const svg = buildProcessWorkflowSvg({
    title: "Example workflow",
    steps,
    transitions: [{ from: "prep", to: "cut", label: "operator-defined" }]
  });
  assert.match(svg, /Example workflow/);
  assert.match(svg, /Setup &amp; preparation/);
  assert.match(svg, /Source: src-demo-1/);
  assert.match(svg, /Source-linked · unverified/);
  assert.match(svg, /operator-defined/);
  assert.match(svg, /No process sequence or machining parameters are inferred/);
});

test("escapes XML-sensitive content", () => {
  const svg = buildProcessWorkflowSvg({
    title: '<unsafe & "title">',
    steps: [{ id: "one", label: '<tool & "fixture">', verificationStatus: "illustrative_only" }]
  });
  assert.match(svg, /&lt;unsafe &amp; &quot;title&quot;&gt;/);
  assert.match(svg, /&lt;tool &amp; &quot;fixture&quot;&gt;/);
  assert.doesNotMatch(svg, /<unsafe/);
});

test("rejects empty, oversized, or malformed step collections", () => {
  assert.throws(() => buildProcessWorkflowSvg({ steps: [] }), /between 1 and 20/);
  assert.throws(() => buildProcessWorkflowSvg({ steps: Array.from({ length: 21 }, (_, i) => ({
    id: String(i), label: "Step", verificationStatus: "illustrative_only"
  })) }), /between 1 and 20/);
  assert.throws(() => buildProcessWorkflowSvg({ steps: [{ id: "x", label: "Step" }] }), /verificationStatus/);
  assert.throws(() => buildProcessWorkflowSvg({ steps: [
    { id: "x", label: "A", verificationStatus: "illustrative_only" },
    { id: "x", label: "B", verificationStatus: "illustrative_only" }
  ] }), /duplicate step id/);
});

test("requires source identifiers for non-illustrative claims", () => {
  assert.throws(() => buildProcessWorkflowSvg({ steps: [
    { id: "x", label: "Claim", verificationStatus: "source_linked_unverified" }
  ] }), /sourceId/);
});

test("rejects transitions to missing nodes, self loops, and duplicates", () => {
  const base = { steps, transitions: [] };
  assert.throws(() => buildProcessWorkflowSvg({ ...base, transitions: [{ from: "prep", to: "missing" }] }), /unknown step/);
  assert.throws(() => buildProcessWorkflowSvg({ ...base, transitions: [{ from: "prep", to: "prep" }] }), /self-referencing/);
  assert.throws(() => buildProcessWorkflowSvg({ ...base, transitions: [
    { from: "prep", to: "cut" }, { from: "prep", to: "cut" }
  ] }), /duplicate transition/);
});

test("rejects too many transitions and invalid transition types", () => {
  const transitions = Array.from({ length: 41 }, () => ({ from: "prep", to: "cut" }));
  assert.throws(() => buildProcessWorkflowSvg({ steps, transitions }), /at most 40/);
  assert.throws(() => buildProcessWorkflowSvg({ steps, transitions: [{ from: "prep", to: "cut", label: 12 }] }), /label must be a string/);
});

test("does not invent transitions when none are provided", () => {
  const svg = buildProcessWorkflowSvg({ steps });
  assert.equal((svg.match(/<g id="transition-/g) ?? []).length, 0);
});


test("renders Serbian workflow status, provenance and accessibility labels when requested", () => {
  const svg = buildProcessWorkflowSvg({
    title: "Primer toka",
    language: "sr",
    steps: [{ id: "one", label: "Priprema", sourceId: "izvor-1", verificationStatus: "source_linked_unverified" }],
    transitions: []
  });
  assert.match(svg, /Povezano sa izvorom · neverifikovano/);
  assert.match(svg, /Izvor: izvor-1/);
  assert.match(svg, /nije uputstvo za obradu/);
  assert.match(svg, /Dijagram sa 1 izričito zadatih faza procesa/);
});

test("rejects unsupported workflow SVG locales", () => {
  assert.throws(() => buildProcessWorkflowSvg({
    language: "de",
    steps: [{ id: "one", label: "Step", verificationStatus: "illustrative_only" }]
  }), /language must be en or sr/);
});
