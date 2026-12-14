import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createVisualIntelligenceEngine } from "../adapters/visual-intelligence-engine.mjs";
import { createRoboscopiaVisualRenderers } from "../adapters/roboscopia-visual-renderers.mjs";

const types = JSON.parse(await readFile(new URL("../data/visual-presentation-types.json", import.meta.url), "utf8")).presentationTypes;
const data = {
  id: "cnc-haas-vf-2ss",
  model: "Haas VF-2SS",
  configurationId: "haas-vf-2ss",
  publicationRights: { decisionRef: "rights-public-display-001", permissions: { PUBLIC_DISPLAY: true } },
  specifications: [{
    name: "X-axis travel", value: 762, unit: "mm", sourceId: "src-0021",
    provenance: { verificationStatus: "source_linked_unverified" },
  }],
};

test("visual engine selects PDF and SVG infographic as explicit technical specification formats", async () => {
  const engine = createVisualIntelligenceEngine({
    presentationTypes: types,
    renderers: createRoboscopiaVisualRenderers(),
  });
  const selection = engine.select({ objectType: "cnc-machine", data });
  const presentation = selection.presentations.find(item => item.id === "technical-specification");
  assert.equal(presentation.status, "renderer_available");
  assert.ok(presentation.formatIds.includes("technical-specification-pdf"));
  assert.ok(presentation.formatIds.includes("technical-infographic-svg"));

  const pdf = await engine.render({
    selection, presentationTypeId: "technical-specification",
    formatId: "technical-specification-pdf", data,
  });
  assert.equal(pdf.ok, true);
  assert.equal(pdf.artifact.contentType, "application/pdf");
  assert.equal(pdf.artifact.formatId, "technical-specification-pdf");
  assert.match(pdf.artifact.manifest.sha256, /^[a-f0-9]{64}$/);
  assert.equal(pdf.artifact.manifest.rightsDecisionRef, "rights-public-display-001");

  const infographic = await engine.render({
    selection, presentationTypeId: "technical-specification",
    formatId: "technical-infographic-svg", data,
  });
  assert.equal(infographic.ok, true);
  assert.equal(infographic.artifact.contentType, "image/svg+xml");
  assert.equal(infographic.artifact.formatId, "technical-infographic-svg");
  assert.match(infographic.artifact.content, /source_linked_unverified/);
});

test("visual engine rejects a format outside the selected presentation contract", async () => {
  const engine = createVisualIntelligenceEngine({
    presentationTypes: types,
    renderers: createRoboscopiaVisualRenderers(),
  });
  const selection = engine.select({ objectType: "cnc-machine", data });
  const result = await engine.render({
    selection, presentationTypeId: "technical-specification",
    formatId: "digital-twin", data,
  });
  assert.deepEqual(result, { ok: false, code: "FORMAT_NOT_SUPPORTED" });
});

test("format renderers independently enforce PUBLIC_DISPLAY permission", async () => {
  const engine = createVisualIntelligenceEngine({
    presentationTypes: types,
    renderers: createRoboscopiaVisualRenderers(),
  });
  const blocked = {
    ...data,
    publicationRights: { decisionRef: "rights-1", permissions: { PROCESS: true } },
  };
  const selection = engine.select({ objectType: "cnc-machine", data: blocked });
  assert.equal(selection.presentations.find(item => item.id === "technical-specification").status, "blocked_rights");
  const result = await engine.render({
    selection, presentationTypeId: "technical-specification",
    formatId: "technical-specification-pdf", data: blocked,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "BLOCKED_RIGHTS");
  assert.throws(
    () => createRoboscopiaVisualRenderers()["technical-specification-pdf"]({ data: blocked }),
    /PUBLIC_DISPLAY_RIGHTS_REQUIRED/,
  );
});

test("explicit legacy specification-dashboard format remains supported", async () => {
  const engine = createVisualIntelligenceEngine({
    presentationTypes: types,
    renderers: createRoboscopiaVisualRenderers(),
  });
  const selection = engine.select({ objectType: "cnc-machine", data });
  const result = await engine.render({
    selection,
    presentationTypeId: "technical-specification",
    formatId: "specification-dashboard",
    data,
  });
  assert.equal(result.ok, true);
  assert.equal(result.artifact.formatId, "specification-dashboard");
  assert.equal(result.artifact.contentType, "text/html");
});
