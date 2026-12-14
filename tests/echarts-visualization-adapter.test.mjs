import test from "node:test";
import assert from "node:assert/strict";
import { buildEChartsOption, buildAccessibleChartRows, mountEChartsVisualization } from "../adapters/echarts-visualization-adapter.mjs";

const base = {
  configurationId: "cfg-a", unit: "kg",
  items: [
    { name: "Payload", value: 14, sourceId: "src-1", verificationStatus: "source_linked_unverified" },
    { name: "Load", value: 8, sourceId: "src-2", verificationStatus: "manufacturer_verified" }
  ]
};

test("bar chart preserves unit, configuration and per-claim provenance", () => {
  const option = buildEChartsOption("bar", base);
  assert.deepEqual(option.xAxis.data, ["Payload", "Load"]);
  assert.equal(option.yAxis.name, "kg");
  assert.equal(option.roboscopia.configurationId, "cfg-a");
  assert.equal(option.roboscopia.provenance[0].verificationStatus, "source_linked_unverified");
});

test("line charts require explicitly supplied ordered points and preserve provenance", () => {
  const option = buildEChartsOption("line", {
    configurationId: "cfg-a", unit: "mm",
    points: [{ x: "2026-01", value: 10, sourceId: "src-a", verificationStatus: "source_linked_unverified" }]
  });
  assert.deepEqual(option.series[0].data, [10]);
  assert.equal(option.xAxis.data[0], "2026-01");
});

test("scatter charts require finite coordinates and explicit units on both axes", () => {
  const option = buildEChartsOption("scatter", {
    configurationId: "cfg-a", xUnit: "mm", yUnit: "N",
    points: [{ x: 2, y: 4, sourceId: "src-a", verificationStatus: "source_linked_unverified" }]
  });
  assert.deepEqual(option.series[0].data, [[2, 4]]);
  assert.equal(option.yAxis.name, "N");
});

test("pie chart rejects arbitrary specifications unless same-whole relationship is explicit", () => {
  assert.throws(() => buildEChartsOption("pie", base), /SAME_WHOLE/);
  const option = buildEChartsOption("pie", { ...base, relationship: "parts_of_same_whole" });
  assert.equal(option.series[0].data.length, 2);
});

test("mixed units, missing source references and missing verification status fail closed", () => {
  assert.throws(() => buildEChartsOption("bar", { ...base, unit: "" }), /UNIT_REQUIRED/);
  assert.throws(() => buildEChartsOption("bar", { ...base, items: [{ ...base.items[0], sourceId: "" }] }), /PROVENANCE_REQUIRED/);
  assert.throws(() => buildEChartsOption("scatter", { configurationId: "cfg-a", xUnit: "mm", yUnit: "N",
    points: [{ x: 1, y: 2, sourceId: "src-a" }] }), /PROVENANCE_REQUIRED/);
});

test("accessible table model exposes the same rows and explicit verification note", () => {
  const model = buildAccessibleChartRows("bar", base);
  assert.equal(model.rows.length, 2);
  assert.match(model.note, /not automatically verified/);
});

test("ECharts mount uses SVG renderer and disposes the chart instance", () => {
  let receivedOption; let disposed = false; let renderer;
  const root = { replaceChildren() {}, setAttribute() {} };
  const result = mountEChartsVisualization(root, { type: "bar", data: base, echarts: {
    init(_root, _theme, opts) { renderer = opts.renderer; return {
      setOption(option) { receivedOption = option; }, dispose() { disposed = true; }
    }; }
  }});
  assert.equal(result.mode, "echarts");
  assert.equal(renderer, "svg");
  assert.equal(receivedOption.yAxis.name, "kg");
  result.dispose();
  assert.equal(disposed, true);
});

test("missing ECharts dependency degrades to accessible table without throwing", () => {
  let children;
  const root = { ownerDocument: { createElement() { return { append() {}, set textContent(value) { this.text = value; } }; } },
    replaceChildren(value) { children = value; } };
  const result = mountEChartsVisualization(root, { type: "bar", data: base });
  assert.equal(result.mode, "accessible-table-fallback");
  assert.ok(children);
});
