import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildEChartsOption } from "../adapters/echarts-visualization-adapter.mjs";

test("CNC workspace uses local ECharts and charts only same-configuration X/Y/Z claims", async () => {
  const html = await readFile(new URL("../cnc-workspace.html", import.meta.url), "utf8");
  const catalog = JSON.parse(await readFile(new URL("../data/cnc.json", import.meta.url), "utf8"));
  const machine = catalog.records.find((record) => record.id === "haas-vf-2ss");
  assert.ok(machine, "the configured CNC model must exist");

  const points = machine.specifications.filter((spec) =>
    /^[XYZ]-axis travel$/.test(spec.name) && Number.isFinite(spec.value)
  );
  assert.equal(points.length, 3);
  assert.equal(new Set(points.map((point) => point.unit)).size, 1);
  assert.deepEqual(points.map((point) => point.value), [762, 406, 508]);
  assert.ok(points.every((point) => point.provenance.sourceId === "src-0021"));
  assert.ok(points.every((point) => point.provenance.verificationStatus === "source_linked_unverified"));

  const option = buildEChartsOption("bar", {
    configurationId: machine.id + ":" + machine.configurationScope,
    unit: points[0].unit,
    items: points.map((point) => ({
      name: point.name,
      value: point.value,
      sourceId: point.provenance.sourceId,
      verificationStatus: point.provenance.verificationStatus
    }))
  });
  assert.deepEqual(option.series[0].data, [762, 406, 508]);
  assert.equal(option.yAxis.name, "mm");
  assert.ok(option.roboscopia.provenance.every((claim) => claim.verificationStatus === "source_linked_unverified"));

  assert.match(html, /\.\/vendor\/echarts\/echarts\.min\.js/);
  assert.match(html, /\.\/adapters\/echarts-visualization-adapter\.mjs/);
  assert.match(html, /mountEChartsVisualization/);
  assert.match(html, /id="cnc-travel-chart"/);
  assert.doesNotMatch(html, /https?:\/\/[^"']*echarts/i, "runtime must not depend on a third-party CDN");
});
