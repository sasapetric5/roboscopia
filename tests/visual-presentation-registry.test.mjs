import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const registry = JSON.parse(await readFile(new URL("../data/visual-presentation-registry.json", import.meta.url), "utf8"));
const formats = registry.families.flatMap(f => f.formats);

test("visual presentation registry has unique family and format identifiers", () => {
  const familyIds = registry.families.map(f => f.id);
  const formatIds = formats.map(f => f.id);
  assert.equal(new Set(familyIds).size, familyIds.length);
  assert.equal(new Set(formatIds).size, formatIds.length);
  assert.ok(familyIds.length >= 5);
  assert.ok(formatIds.length >= 20);
});

test("every visual format declares purpose, data contract and renderer", () => {
  for (const format of formats) {
    assert.ok(format.title, format.id);
    assert.ok(format.purpose, format.id);
    assert.ok(Array.isArray(format.data) && format.data.length > 0, format.id);
    assert.ok(format.renderer, format.id);
  }
});

test("all presentations preserve provenance, configuration and evidence status", () => {
  for (const field of ["productId","configurationId","dataSnapshotHash","sourceReferences","claimVerificationStates","units","assumptions","rendererVersion","rightsDecisionRefs"]) {
    assert.ok(registry.universalMetadata.includes(field), field);
  }
  assert.equal(registry.publicationRules.unverifiedValuesMustBeMarked, true);
  assert.equal(registry.publicationRules.configurationMismatchBlocksPublication, true);
  assert.equal(registry.publicationRules.rightsGateForExternalAssets, true);
});

test("external artwork and digital twins cannot bypass asset rights review", () => {
  const external = formats.filter(f => ["media-storyboard","digital-twin","exploded-view","cutaway-section"].includes(f.id));
  assert.equal(external.length, 4);
  assert.ok(external.every(f => f.guard || f.id === "media-storyboard"));
  assert.equal(registry.publicationRules.rightsGateForExternalAssets, true);
});
