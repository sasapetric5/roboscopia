import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const canonical = JSON.parse(await readFile(new URL("../data/visual-presentation-types.json", import.meta.url), "utf8"));
const registry = JSON.parse(await readFile(new URL("../data/visual-presentation-registry.json", import.meta.url), "utf8"));
const registeredFormatIds = registry.families.flatMap(f => f.formats.map(x => x.id));
const mappedFormatIds = canonical.presentationTypes.flatMap(t => t.formatIds);

test("canonical visual intelligence taxonomy contains exactly 18 unique presentation types", () => {
  assert.equal(canonical.canonicalPresentationTypeCount, 18);
  assert.equal(canonical.presentationTypes.length, 18);
  const ids = canonical.presentationTypes.map(t => t.id);
  assert.equal(new Set(ids).size, 18);
});

test("all 33 registered visual formats map exactly once to a canonical type", () => {
  assert.equal(registeredFormatIds.length, 33);
  assert.equal(mappedFormatIds.length, registeredFormatIds.length);
  assert.equal(new Set(mappedFormatIds).size, mappedFormatIds.length);
  assert.deepEqual([...mappedFormatIds].sort(), [...registeredFormatIds].sort());
});

test("each presentation type declares selection inputs, data needs and honest implementation status", () => {
  for (const type of canonical.presentationTypes) {
    assert.ok(type.title, type.id);
    assert.ok(type.objectTypes.length > 0, type.id);
    assert.ok(type.requiredData.length > 0, type.id);
    assert.ok(type.selectionRule, type.id);
    if (type.id === "technical-specification") {
      assert.equal(type.generatorStatus, "html_pdf_and_svg_renderers_available", type.id);
    } else {
      assert.equal(type.generatorStatus, "contract_only", type.id);
    }
  }
});

test("the five content channels are independently registered", () => {
  assert.deepEqual(canonical.contentChannels.map(x => x.id), ["text","images","video","pdf","infographics"]);
  for (const channel of canonical.contentChannels) {
    assert.ok(channel.title);
    assert.ok(channel.purpose);
    assert.equal(channel.provenanceRequired, true);
  }
});

test("automatic selection cannot bypass evidence, configuration or rights controls", () => {
  assert.equal(canonical.selectionPolicy.automaticSelection, true);
  assert.equal(canonical.selectionPolicy.multipleTypesPerObject, true);
  assert.equal(canonical.selectionPolicy.multipleChannelsPerObject, true);
  for (const required of ["configurationId","availableEvidence","verificationStates","rightsDecisions"]) {
    assert.ok(canonical.selectionPolicy.selectionInputs.includes(required));
  }
  assert.ok(canonical.selectionPolicy.rules.some(x => x.includes("rights gate")));
  assert.ok(canonical.selectionPolicy.humanReviewTriggers.includes("unclear rights holder or license"));
});
