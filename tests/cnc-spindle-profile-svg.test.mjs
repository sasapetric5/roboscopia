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

test("renders independent spindle metrics with units and provenance", () => {
  const svg = buildCncSpindleProfileSvg(catalog);
  assert.match(svg, /CNC spindle capability profiles/);
  assert.match(svg, /12000 rpm/);
  assert.match(svg, /22.4 kW/);
  assert.match(svg, /122 Nm/);
  assert.match(svg, /source_linked_unverified/);
  assert.match(svg, /src-1/);
  assert.equal((svg.match(/class="tile"/g) || []).length, 3);
});

test("does not invent missing metrics or include unrelated specifications", () => {
  const svg = buildCncSpindleProfileSvg({
    records: [{ id: "m", model: "M", specifications: [
      { name: "Tool changer capacity", value: 30, unit: "tools" },
      { name: "Maximum spindle speed", value: "12000", unit: "rpm" }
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
  assert.match(svg, /· A<\/text>/);
  assert.match(svg, /· B<\/text>/);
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
