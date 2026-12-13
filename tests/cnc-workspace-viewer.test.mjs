import test from "node:test";
import assert from "node:assert/strict";
import { buildCncWorkspaceMachines, buildCncWorkspaceSvg } from "../adapters/cnc-workspace-viewer.mjs";

const catalog = {
  manufacturers: [{ id: "maker", name: "Machine Works" }],
  records: [{
    id: "mill-a", manufacturerId: "maker", model: "Mill A",
    configurationScope: "standard",
    specifications: [
      { name: "X-axis travel", value: 500, unit: "mm", sourceId: "src-x", provenance: { verificationStatus: "source_linked_unverified" } },
      { name: "Y-axis travel", value: 300, unit: "mm", sourceId: "src-y", provenance: { verificationStatus: "source_linked_unverified" } },
      { name: "Z-axis travel", value: 250, unit: "mm", sourceId: "src-z", provenance: { verificationStatus: "source_linked_unverified" } }
    ]
  }]
};

test("builds workspace only from complete explicit X/Y/Z claims in one unit", () => {
  const machines = buildCncWorkspaceMachines(catalog);
  assert.equal(machines.length, 1);
  assert.deepEqual(machines[0].axes.map((axis) => axis.value), [500, 300, 250]);
  assert.equal(machines[0].manufacturer, "Machine Works");
  assert.equal(machines[0].provenance[0].sourceId, "src-x");
});

test("does not infer missing axes or mix units", () => {
  const machines = buildCncWorkspaceMachines({ records: [
    { id: "missing", model: "Missing", specifications: [
      { name: "X-axis travel", value: 100, unit: "mm" },
      { name: "Y-axis travel", value: 100, unit: "mm" }
    ] },
    { id: "mixed", model: "Mixed", specifications: [
      { name: "X-axis travel", value: 100, unit: "mm" },
      { name: "Y-axis travel", value: 100, unit: "mm" },
      { name: "Z-axis travel", value: 100, unit: "in" }
    ] }
  ] });
  assert.deepEqual(machines, []);
});

test("renders an accessible illustrative envelope with source and verification lineage", () => {
  const machine = buildCncWorkspaceMachines(catalog)[0];
  const svg = buildCncWorkspaceSvg(machine);
  assert.match(svg, /role="img"/);
  assert.match(svg, /Illustrative CNC workspace envelope/);
  assert.match(svg, /X: 500 mm/);
  assert.match(svg, /source_linked_unverified/);
  assert.match(svg, /src-x/);
  assert.match(svg, /not a manufacturer CAD model/i);
});

test("rotation and zoom are bounded and labels are escaped", () => {
  const machine = { ...buildCncWorkspaceMachines(catalog)[0], model: "<script>alert(1)</script>" };
  const svg = buildCncWorkspaceSvg(machine, { rotation: 999, zoom: 99 });
  assert.match(svg, /&lt;script&gt;/);
  assert.doesNotMatch(svg, /<script>/);
  assert.throws(() => buildCncWorkspaceSvg({ ...machine, axes: machine.axes.slice(0, 2) }), /explicit X, Y and Z/);
});

test("enforces a bounded number of machines", () => {
  const record = catalog.records[0];
  assert.throws(() => buildCncWorkspaceMachines({ records: Array.from({ length: 13 }, (_, i) => ({
    ...record, id: "machine-" + i
  })) }), /at most 12/);
});

test("builds a normalized 3D workspace model without inventing geometry", async () => {
  const { buildCncWorkspace3DGeometry } = await import("../adapters/cnc-workspace-viewer.mjs");
  const machine = buildCncWorkspaceMachines(catalog)[0];
  const model = buildCncWorkspace3DGeometry(machine);
  assert.deepEqual(model.dimensions, { x: 1, y: 0.6, z: 0.5 });
  assert.deepEqual(model.values, { X: 500, Y: 300, Z: 250 });
  assert.equal(model.unit, "mm");
  assert.equal(model.provenance.length, 3);
});

test("rejects incomplete, mixed-unit and non-positive 3D geometry", async () => {
  const { buildCncWorkspace3DGeometry } = await import("../adapters/cnc-workspace-viewer.mjs");
  const machine = buildCncWorkspaceMachines(catalog)[0];
  assert.throws(() => buildCncWorkspace3DGeometry({ ...machine, axes: machine.axes.slice(0, 2) }), /explicit X, Y and Z/);
  assert.throws(() => buildCncWorkspace3DGeometry({ ...machine, axes: machine.axes.map((a, i) => i ? a : { ...a, unit: "in" }) }), /one explicit unit/);
  assert.throws(() => buildCncWorkspace3DGeometry({ ...machine, axes: machine.axes.map((a, i) => i ? a : { ...a, value: 0 }) }), /positive finite values/);
});
