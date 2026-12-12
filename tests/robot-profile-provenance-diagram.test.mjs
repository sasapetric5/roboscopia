import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildRobotProvenanceDiagram } from "../adapters/robot-provenance-diagram.mjs";
import { buildTechnicalDiagramSvg } from "../adapters/technical-diagram-svg.mjs";

test("robot profile mounts an accessible provenance diagram without upgrading evidence or rights", async () => {
  const html = await readFile(new URL("../robot-profile.html", import.meta.url), "utf8");
  assert.match(html, /technical-diagram-svg\.mjs/);
  assert.match(html, /robot-provenance-diagram\.mjs/);
  assert.match(html, /provenance-map/);
  assert.match(html, /do not verify specification values/i);
  const database = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  const records = database.records.filter(record => buildRobotProvenanceDiagram(record));
  assert.ok(records.length > 0);
  for (const record of records) {
    const graph = buildRobotProvenanceDiagram(record);
    const svg = buildTechnicalDiagramSvg(graph, { width: 960, nodeWidth: 640, nodeHeight: 76, gapY: 42, columns: 1 });
    assert.match(svg, /aria-labelledby="diagram-title diagram-description"/);
    assert.match(svg, /provenance only · unverified/);
    assert.match(svg, /source references/);
    assert.doesNotMatch(svg, /https:\/\//, "diagram should not present source URLs as evidence");
  }
});
