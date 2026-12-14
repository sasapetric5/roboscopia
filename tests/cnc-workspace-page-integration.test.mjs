import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("CNC workspace page integrates spindle and motion views without machine-control endpoints", async () => {
  const html = await readFile(new URL("../cnc-workspace.html", import.meta.url), "utf8");
  assert.match(html, /buildCncSpindleProfileSvg/);
  assert.match(html, /mountCncMotionPreview/);
  assert.match(html, /spindle-profile/);
  assert.match(html, /motion-preview/);
  assert.match(html, /not an official manufacturer CAD model/i);
  assert.doesNotMatch(html, /WebSocket|serial\.requestPort|navigator\.usb|sendGcode|executeGcode/i);
});
