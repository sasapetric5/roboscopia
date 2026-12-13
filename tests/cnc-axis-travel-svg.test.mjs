import test from "node:test";
import assert from "node:assert/strict";
import { buildCncAxisTravelSvg } from "../adapters/cnc-axis-travel-svg.mjs";

const catalog = {
  manufacturers: [{ id: "maker", name: "Machine Works" }],
  records: [{
    id: "machine-a", manufacturerId: "maker", model: "A-100",
    configurationScope: "standard_configuration",
    specifications: [
      { name: "X-axis travel", value: 500, unit: "mm", sourceId: "src-1", provenance: { verificationStatus: "source_linked_unverified" } },
      { name: "Y-axis travel", value: 300, unit: "mm", sourceId: "src-1", provenance: { verificationStatus: "source_linked_unverified" } },
      { name: "Z-axis travel", value: 250, unit: "mm", sourceId: "src-1", provenance: { verificationStatus: "source_linked_unverified" } },
      { name: "Spindle speed", value: 12000, unit: "rpm", sourceId: "src-1" }
    ]
  }]
};

test("renders only explicit positive numeric X/Y/Z travel claims with provenance", () => {
  const svg = buildCncAxisTravelSvg(catalog);
  assert.match(svg, /A-100/);
  assert.match(svg, /X/);
  assert.match(svg, /500 mm/);
  assert.match(svg, /source_linked_unverified/);
  assert.match(svg, /src-1/);
  assert.doesNotMatch(svg, /12000 rpm/);
});

test("does not invent missing axes or combine different machine configurations", () => {
  const svg = buildCncAxisTravelSvg({
    records: [
      catalog.records[0],
      { id: "machine-b", model: "B-200", configurationScope: "optional_configuration",
        specifications: [{ name: "X-axis travel", value: 900, unit: "mm" }] }
    ]
  });
  assert.equal((svg.match(/class="model"/g) || []).length, 2);
  assert.match(svg, /standard_configuration/);
  assert.match(svg, /optional_configuration/);
  assert.equal((svg.match(/class="axis"/g) || []).length, 4);
});

test("omits nonnumeric, non-finite, zero, negative, and unitless claims", () => {
  const svg = buildCncAxisTravelSvg({ records: [{
    id: "machine-c", model: "C-300", specifications: [
      { name: "X-axis travel", value: "500", unit: "mm" },
      { name: "Y-axis travel", value: Number.NaN, unit: "mm" },
      { name: "Z-axis travel", value: 200, unit: "" },
      { name: "X-axis travel", value: 0, unit: "mm" },
      { name: "Y-axis travel", value: -10, unit: "mm" }
    ]
  }] });
  assert.equal(svg, null);
});

test("escapes untrusted labels and enforces machine bounds", () => {
  const svg = buildCncAxisTravelSvg({ records: [{
    id: "machine-x", model: "<script>alert(1)</script>",
    specifications: [{ name: "X-axis travel", value: 1, unit: "mm" }]
  }] });
  assert.match(svg, /&lt;script&gt;/);
  assert.doesNotMatch(svg, /<script>/);
  const records = Array.from({ length: 13 }, (_, i) => ({
    id: String(i), model: "M" + i, specifications: [{ name: "X-axis travel", value: 1, unit: "mm" }]
  }));
  assert.throws(() => buildCncAxisTravelSvg({ records }), /at most 12/);
});

test("does not compare bar lengths across unlike units", () => {
  const svg = buildCncAxisTravelSvg({ records: [
    { id: "mm", model: "Metric", specifications: [{ name: "X-axis travel", value: 500, unit: "mm" }] },
    { id: "in", model: "Imperial", specifications: [{ name: "X-axis travel", value: 20, unit: "in" }] }
  ] });
  const widths = [...svg.matchAll(/<rect x="54" y="[0-9]+" width="([^"]+)"/g)].map((m) => Number(m[1]));
  assert.equal(widths.length, 2);
  assert.equal(widths[0], widths[1]);
});
