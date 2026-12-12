import test from "node:test";
import assert from "node:assert/strict";
import { buildSpecificationChartGroups, formatSpecificationChartValue } from "../adapters/robot-specification-chart.mjs";

test("chart groups include only finite numeric specifications with explicit units", () => {
  const groups = buildSpecificationChartGroups([
    { name: "Payload", value: 14, unit: "kg", sourceId: "src-1", provenance: { verificationStatus: "source_linked_unverified" } },
    { name: "Speed", value: 1.6, unit: "m/s" },
    { name: "Ingress protection", value: "IP54", unit: "" },
    { name: "Dimensions", value: "70 × 31 × 40", unit: "cm" },
    { name: "Unknown", value: null, unit: "kg" },
    { name: "NaN", value: Number.NaN, unit: "kg" },
    { name: "No unit", value: 5, unit: " " }
  ]);
  assert.deepEqual(groups.map(x => x.unit), ["kg", "m/s"]);
  assert.equal(groups[0].configurationId, "configuration_unspecified");
  assert.deepEqual(groups[0].items.map(x => x.name), ["Payload"]);
  assert.equal(groups[0].items[0].verificationStatus, "source_linked_unverified");
});

test("different units are never combined into one numeric series", () => {
  const groups = buildSpecificationChartGroups([
    { name: "Mass", value: 33.8, unit: "kg" },
    { name: "Power", value: 1.2, unit: "kW" },
    { name: "Battery", value: 564, unit: "Wh" }
  ]);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups.map(x => x.items.length), [1, 1, 1]);
});

test("non-array input and empty specifications return no chart groups", () => {
  assert.deepEqual(buildSpecificationChartGroups(null), []);
  assert.deepEqual(buildSpecificationChartGroups([]), []);
});

test("formatted values preserve the declared unit and never invent missing values", () => {
  assert.equal(formatSpecificationChartValue(14, "kg"), "14 kg");
  assert.equal(formatSpecificationChartValue(null, "kg"), "Not available");
});

test("different configuration identities are never merged in the same unit group", () => {
  const groups = buildSpecificationChartGroups([
    { name: "Payload A", value: 10, unit: "kg", provenance: { configurationId: "air" } },
    { name: "Payload B", value: 12, unit: "kg", provenance: { configurationId: "pro" } },
    { name: "Payload unspecified", value: 8, unit: "kg" }
  ]);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups.map(x => x.configurationId), ["air", "configuration_unspecified", "pro"]);
  assert.ok(groups.every(x => x.items.length === 1));
});
