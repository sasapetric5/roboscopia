import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildCatalogTaxonomyDryRun } from "../scripts/catalog-taxonomy-dry-run.mjs";

test("dry-run classifies existing robot and CNC catalog without mutating input records", async () => {
  const [robotsCatalog, cncCatalog] = await Promise.all([
    readFile(new URL("../data/robots.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../data/cnc.json", import.meta.url), "utf8").then(JSON.parse)
  ]);
  const beforeRobots = JSON.stringify(robotsCatalog);
  const beforeCnc = JSON.stringify(cncCatalog);
  const report = buildCatalogTaxonomyDryRun({ robotsCatalog, cncCatalog });
  assert.equal(JSON.stringify(robotsCatalog), beforeRobots);
  assert.equal(JSON.stringify(cncCatalog), beforeCnc);
  assert.equal(report.mode, "read_only_catalog_dry_run");
  assert.ok(report.counts.records > 0);
  assert.ok(report.counts.roboticsRecords > 0);
  assert.ok(report.counts.cncRecords > 0);
  assert.equal(report.policy.catalogMutationAllowed, false);
  assert.equal(report.policy.catalogPersistencePerformed, false);
  assert.equal(report.policy.technicalVerificationPerformed, false);
  assert.equal(report.policy.publicationEligibilityChanged, false);
});

test("dry-run separates CNC machine type, machining process and axis count", async () => {
  const cncCatalog = await readFile(new URL("../data/cnc.json", import.meta.url), "utf8").then(JSON.parse);
  const robotsCatalog = { records: [] };
  const report = buildCatalogTaxonomyDryRun({ robotsCatalog, cncCatalog });
  const fiveAxis = report.records.find(item => item.recordId === "okuma-mu-s600v");
  assert.ok(fiveAxis);
  const ids = new Set(fiveAxis.taxonomyClassifications.map(item => item.id));
  assert.ok(ids.has("cnc.milling"));
  assert.ok(!ids.has("process.milling"), "machine type and axes must not be used to infer a machining process");
  assert.ok(ids.has("axis_configuration.5"));
});

test("dry-run preserves uncertain products as review-required", () => {
  const report = buildCatalogTaxonomyDryRun({
    robotsCatalog: { records: [{ id: "unknown-robot", model: "Model Q" }] },
    cncCatalog: { records: [] }
  });
  assert.equal(report.records[0].status, "review_required");
  assert.equal(report.records[0].taxonomyClassifications.length, 0);
});
