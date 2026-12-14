import test from "node:test";
import assert from "node:assert/strict";
import { buildCncSpindleProfileSvg } from "../adapters/cnc-spindle-profile-svg.mjs";

const catalog = {
  manufacturers: [{ id: "maker", name: "Example CNC" }],
  records: [{
    id: "machine-a", model: "A-100", manufacturerId: "maker",
    specifications: [
      { name: "Maximum spindle speed", value: 12000, unit: "rpm", sourceId: "src-1", verificationStatus: "source_linked_unverified" },
      { name: "Maximum spindle power", value: 22.4, unit: "kW", sourceId: "src-1", verificationStatus: "source_linked_unverified" },
      { name: "Maximum spindle torque", value: 122, unit: "Nm", sourceId: "src-1", verificationStatus: "source_linked_unverified" },
      { name: "Tool changer capacity", value: 30, unit: "tools", sourceId: "src-1" }
    ]
  }]
};

test("renders independent positive spindle metrics with units and provenance", () => {
  const svg = buildCncSpindleProfileSvg(catalog);
  assert.match(svg, /CNC spindle capability profiles/);
  assert.match(svg, /12000 rpm/);
  assert.match(svg, /22.4 kW/);
  assert.match(svg, /122 Nm/);
  assert.match(svg, /source_linked_unverified/);
  assert.match(svg, /src-1/);
  assert.equal((svg.match(/class="tile"/g) || []).length, 3);
});

test("preserves explicitly supplied positive numeric ranges and dual ratings verbatim", () => {
  const svg = buildCncSpindleProfileSvg({
    records: [
      { id: "okuma", model: "MU-S600V", specifications: [
        { name: "Spindle speed", value: "50–12,000", unit: "min⁻¹", sourceId: "src-0022", provenance: { verificationStatus: "source_linked_unverified" } },
        { name: "Spindle motor power", value: "15/11", unit: "kW", sourceId: "src-0022" }
      ] }
    ]
  });
  assert.match(svg, /50–12,000 min⁻¹/);
  assert.match(svg, /15\/11 kW/);
  assert.match(svg, /src-0022/);
  assert.match(svg, /source_linked_unverified/);
});

test("omits unrelated, nonnumeric, non-finite, zero, negative and malformed string claims", () => {
  const svg = buildCncSpindleProfileSvg({
    records: [{ id: "m", model: "M", specifications: [
      { name: "Tool changer capacity", value: 30, unit: "tools" },
      { name: "Maximum spindle speed", value: "   ", unit: "rpm" },
      { name: "Maximum spindle torque", value: {}, unit: "Nm" },
      { name: "Spindle power", value: 20, unit: "" },
      { name: "Maximum spindle speed", value: 0, unit: "rpm" },
      { name: "Maximum spindle power", value: -4, unit: "kW" },
      { name: "Maximum spindle torque", value: "fast", unit: "Nm" }
    ] }]
  });
  assert.equal(svg, null);
});

test("keeps machine profiles separate and supports documented speed aliases", () => {
  const svg = buildCncSpindleProfileSvg({
    records: [
      { id: "a", model: "A", specifications: [{ name: "Spindle speed", value: 9000, unit: "min⁻¹" }] },
      { id: "b", model: "B", specifications: [{ name: "Maximum spindle speed", value: 12000, unit: "rpm" }] }
    ]
  });
  assert.match(svg, /9000 min⁻¹/);
  assert.match(svg, /12000 rpm/);
  assert.ok(svg.includes("· A</text>"));
  assert.ok(svg.includes("· B</text>"));
});

test("escapes untrusted labels and rejects oversized machine sets", () => {
  const svg = buildCncSpindleProfileSvg({
    manufacturers: [{ id: "maker", name: "<script>Maker</script>" }],
    records: [{ id: "a", model: "<img>", manufacturerId: "maker", specifications: [
      { name: "Maximum spindle speed", value: 1000, unit: "rpm" }
    ] }]
  });
  assert.match(svg, /&lt;script&gt;Maker/);
  assert.match(svg, /&lt;img&gt;/);
  assert.doesNotMatch(svg, /<script>|<img>/);

  const records = Array.from({ length: 13 }, (_, index) => ({
    id: String(index), model: "M" + index,
    specifications: [{ name: "Maximum spindle speed", value: 1000, unit: "rpm" }]
  }));
  assert.throws(() => buildCncSpindleProfileSvg({ records }), /at most 12/);
});

test("localizes spindle profile title and metric labels to Serbian", () => {
  const svg = buildCncSpindleProfileSvg(catalog, { language: "sr" });
  assert.match(svg, /Profili karakteristika CNC vretena/);
  assert.match(svg, /Brzina vretena/);
  assert.match(svg, /Snaga vretena/);
  assert.match(svg, /Obrtni moment vretena/);
});
