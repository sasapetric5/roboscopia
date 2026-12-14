import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const root = new URL("../vendor/echarts/", import.meta.url);
const expectedSha256 = "b66b25aeb4df84e33199dc21694014d336d222cbd9deb0e5a7c14bd6aa0d0fd0";

test("vendored Apache ECharts runtime matches pinned upstream bytes and license", async () => {
  const runtime = await readFile(new URL("echarts.min.js", root));
  const license = await readFile(new URL("LICENSE", root), "utf8");
  const notice = await readFile(new URL("NOTICE", root), "utf8");
  const upstream = await readFile(new URL("UPSTREAM.md", root), "utf8");
  const d3License = await readFile(new URL("licenses/LICENSE-d3", root), "utf8");
  const digest = createHash("sha256").update(runtime).digest("hex");

  assert.equal(digest, expectedSha256, "vendored ECharts bytes must match the pinned SHA-256");
  assert.match(runtime.toString("utf8"), /version="6\.1\.0"/);
  assert.match(license, /Apache License\s+Version 2\.0/);
  assert.match(notice, /Apache ECharts/);
  assert.match(d3License, /Copyright/);
  assert.match(d3License, /All rights reserved/);
  assert.match(d3License, /Redistribution and use in source and binary forms/);
  assert.match(upstream, new RegExp(expectedSha256));
});
