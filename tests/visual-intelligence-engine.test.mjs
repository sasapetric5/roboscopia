import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createVisualIntelligenceEngine } from "../adapters/visual-intelligence-engine.mjs";

const types = JSON.parse(await readFile(new URL("../data/visual-presentation-types.json", import.meta.url), "utf8")).presentationTypes;
const base = {
  id: "robot-1", description: "Robot technical profile", configurationId: "cfg-a", dataSnapshotHash: "sha256:fixture",
  specifications: [{ name: "Payload", value: 14, unit: "kg", sourceId: "source-1", provenance: { configurationId: "cfg-a", verificationStatus: "source_linked_unverified" } }],
};

test("engine validates the canonical 18 presentation type contract", () => {
  assert.throws(() => createVisualIntelligenceEngine({ presentationTypes: types.slice(1) }), /18_PRESENTATION_TYPES/);
  assert.equal(createVisualIntelligenceEngine({ presentationTypes: types }).select({ objectType: "robot", data: base }).ok, true);
});

test("selection preserves source, units, configuration and verification state", () => {
  const result = createVisualIntelligenceEngine({ presentationTypes: types }).select({ objectType: "robot", data: base });
  assert.equal(result.configurationId, "cfg-a");
  assert.deepEqual(result.provenance.sourceReferences, ["source-1"]);
  assert.deepEqual(result.provenance.units, ["kg"]);
  assert.equal(result.provenance.claimVerificationStates[0].status, "source_linked_unverified");
  assert.ok(result.presentations.some(item => item.id === "technical-specification" && item.status === "blocked_rights"));
  assert.ok(result.presentations.some(item => item.id === "digital-twin" && item.status === "missing_data"));
});

test("image, video and PDF channels fail closed without explicit public-display permission", () => {
  const data = { ...base, assets: [
    { id: "img-1", kind: "image", sha256: "abc", sourceId: "source-1", rights: { decisionRef: "rights-1", permissions: { DOWNLOAD: true } } },
    { id: "vid-1", kind: "video", sha256: "def", sourceId: "source-1" },
    { id: "pdf-1", kind: "pdf", sha256: "ghi", sourceId: "source-1" },
  ]};
  const result = createVisualIntelligenceEngine({ presentationTypes: types }).select({ objectType: "robot", data });
  for (const id of ["images", "video", "pdf"]) assert.equal(result.channels.find(x => x.id === id).status, "blocked_rights");
});

test("approved media requires hash, source, decision reference and PUBLIC_DISPLAY", () => {
  const data = { ...base, assets: [{ id: "img-1", kind: "image", sha256: "abc", sourceId: "source-1", rights: { decisionRef: "rights-1", permissions: { PUBLIC_DISPLAY: true } } }] };
  const result = createVisualIntelligenceEngine({ presentationTypes: types }).select({ objectType: "robot", data });
  assert.equal(result.channels.find(x => x.id === "images").status, "eligible");
});

test("renderer returns a provenance envelope without publishing", async () => {
  const engine = createVisualIntelligenceEngine({ presentationTypes: types, renderers: {
    "technical-specification": async () => ({ contentType: "image/svg+xml", content: "<svg/>" }),
  }});
  const authorizedData = {
    ...base,
    publicationRights: { decisionRef: "rights-1", permissions: { PUBLIC_DISPLAY: true } },
  };
  const selection = engine.select({ objectType: "robot", data: authorizedData });
  const result = await engine.render({ selection, presentationTypeId: "technical-specification", data: authorizedData });
  assert.equal(result.ok, true);
  assert.deepEqual(result.artifact.sourceReferences, ["source-1"]);
  assert.equal(result.artifact.units[0], "kg");
  assert.equal(result.artifact.contentType, "image/svg+xml");
});


test("text and infographic channels require a separate PUBLIC_DISPLAY rights decision", () => {
  const engine = createVisualIntelligenceEngine({ presentationTypes: types });
  const withoutRights = engine.select({ objectType: "robot", data: base });
  assert.equal(withoutRights.channels.find(x => x.id === "text").status, "blocked_rights");
  assert.equal(withoutRights.channels.find(x => x.id === "infographics").status, "blocked_rights");
  const withRights = engine.select({ objectType: "robot", data: {
    ...base,
    publicationRights: { decisionRef: "text-rights-1", permissions: { PUBLIC_DISPLAY: true } },
  }});
  assert.equal(withRights.channels.find(x => x.id === "text").status, "eligible");
  assert.equal(withRights.channels.find(x => x.id === "infographics").status, "eligible");
  assert.ok(withRights.provenance.rightsDecisionRefs.includes("text-rights-1"));
});

test("technical specification presentation is blocked without record-level PUBLIC_DISPLAY clearance", () => {
  const engine = createVisualIntelligenceEngine({
    presentationTypes: types,
    renderers: { "technical-specification": () => ({ contentType: "text/html", content: "<p/>" }) },
  });
  const selection = engine.select({ objectType: "robot", data: base });
  assert.equal(selection.presentations.find(item => item.id === "technical-specification").status, "blocked_rights");
});
