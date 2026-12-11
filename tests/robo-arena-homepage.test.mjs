import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("homepage exposes Robo Arena in primary navigation and hero action", () => {
  const html = read("index.html");
  assert.match(html, /href="knowledge-base\.html#arena"[^>]*>Robo Arena</);
  assert.match(html, /data-en="Enter Robo Arena" data-sr="Uđite u Robo Arenu"/);
});

test("homepage loads the repository's unbranded concept artwork", () => {
  const html = read("index.html");
  assert.match(html, /assets\/roboscopia\/lab-laboratory-wide\.webp/);
  const arena = read("knowledge-base.html");
  assert.match(arena, /assets\/roboscopia\/robot-portrait\.webp/);
  for (const file of ["assets/roboscopia/lab-laboratory-wide.webp", "assets/roboscopia/robot-portrait.webp"]) {
    const stat = fs.statSync(path.join(root, file));
    assert.ok(stat.size > 10000, file + " must be a real optimized image asset");
  }
});

test("knowledge base exposes Robo Arena and keeps the three-model comparison controls", () => {
  const html = read("knowledge-base.html");
  assert.match(html, /id="arena"/);
  assert.match(html, /id="comparebar"/);
  assert.match(html, /id="showCompare"/);
  assert.match(html, /selected\.size\s*>=\s*3/);
  assert.match(html, /createRobotCatalogComparisonRuntime/);
});

test("concept artwork is explicitly not represented as a manufacturer product photograph", () => {
  const docs = read("docs/ROBO_ARENA_AND_VISUAL_IDENTITY.md");
  assert.match(docs, /unbranded visual concept/);
  assert.match(docs, /not a real commercially available robot/);
  assert.match(docs, /must not be attached to a product profile/);
});


test("comparison UI labels configuration and measurement-condition mismatches", () => {
  const html = read("knowledge-base.html");
  assert.match(html, /configuration_mismatch:lang===\"en\"\?\"Configuration mismatch\":\"Različita konfiguracija\"/);
  assert.match(html, /measurement_conditions_mismatch:lang===\"en\"\?\"Measurement conditions differ\":\"Različiti uslovi merenja\"/);
});
