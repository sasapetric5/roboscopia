import test from "node:test";
import assert from "node:assert/strict";
import { buildCncMotionPreview } from "../adapters/cnc-motion-preview.mjs";

const machine = {
  id: "mill-a", manufacturer: "Machine Works", model: "Mill A", unit: "mm",
  axes: [{ axis: "X", value: 500, unit: "mm" }, { axis: "Y", value: 300, unit: "mm" }, { axis: "Z", value: 250, unit: "mm" }],
  provenance: [{ axis: "X", sourceId: "src-1", verificationStatus: "source_linked_unverified" }]
};

test("generates sequential normalized axis movement without exceeding explicit limits", () => {
  assert.deepEqual(buildCncMotionPreview(machine, 0).positions, { X: 0, Y: 0, Z: 0 });
  assert.deepEqual(buildCncMotionPreview(machine, 1 / 6).positions, { X: 250, Y: 0, Z: 0 });
  assert.deepEqual(buildCncMotionPreview(machine, 0.5).positions, { X: 500, Y: 150, Z: 0 });
  assert.deepEqual(buildCncMotionPreview(machine, 1).positions, { X: 500, Y: 300, Z: 250 });
});

test("clamps progress and preserves provenance and units", () => {
  const model = buildCncMotionPreview(machine, 5);
  assert.equal(model.progress, 1);
  assert.equal(model.unit, "mm");
  assert.equal(model.provenance[0].verificationStatus, "source_linked_unverified");
});

test("rejects incomplete axes, mixed units, invalid travel and non-finite progress", () => {
  assert.throws(() => buildCncMotionPreview({ ...machine, axes: machine.axes.slice(0, 2) }, 0), /explicit X, Y and Z/);
  assert.throws(() => buildCncMotionPreview({ ...machine, axes: machine.axes.map((axis, i) => i ? axis : { ...axis, unit: "in" }) }, 0), /one unit/);
  assert.throws(() => buildCncMotionPreview({ ...machine, axes: machine.axes.map((axis, i) => i ? axis : { ...axis, value: 0 }) }, 0), /positive finite/);
  assert.throws(() => buildCncMotionPreview(machine, Number.NaN), /finite/);
});
