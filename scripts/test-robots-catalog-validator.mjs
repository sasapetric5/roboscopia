#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const validator = path.join(root, "scripts/validate-robots-catalog.mjs");
const original = JSON.parse(fs.readFileSync(path.join(root, "data/robots.json"), "utf8"));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "roboscopia-catalog-validator-"));
const run = (catalog, expectedPass, label) => {
  const fixture = path.join(temp, `${label}.json`);
  fs.writeFileSync(fixture, JSON.stringify(catalog));
  const result = spawnSync(process.execPath, [validator, fixture], { encoding: "utf8" });
  assert.equal(result.status === 0, expectedPass, `${label}: ${result.stderr || result.stdout}`);
  return result;
};
try {
  run(original, true, "valid-catalog");
  const unknownId = structuredClone(original);
  unknownId.records[0].specifications[0].sourceId = "src-does-not-exist";
  run(unknownId, false, "unknown-source-id");
  const wrongUrl = structuredClone(original);
  wrongUrl.records[0].specifications[0].source = "https://example.org/not-the-registered-document";
  run(wrongUrl, false, "source-url-registry-mismatch");
  const missingRegistry = structuredClone(original);
  missingRegistry.sources = missingRegistry.sources.filter(source => source.id !== missingRegistry.records[0].specifications[0].sourceId);
  run(missingRegistry, false, "missing-registry-entry");
  console.log("Catalog validator tests passed: valid registry mapping accepted; unknown IDs, URL mismatches and missing registry entries rejected.");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
