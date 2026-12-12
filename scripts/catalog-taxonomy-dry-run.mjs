import { readFile } from "node:fs/promises";
import { classifyProductTaxonomy } from "./product-taxonomy-classifier.mjs";

function classifyRecord(record, domain) {
  const title = [record.manufacturer, record.model, record.name].filter(Boolean).join(" ");
  const description = [
    record.summary, record.description, record.family, record.machineType,
    record.variant, record.applications?.join(" ")
  ].filter(Boolean).join(" ");
  const suppliedCategory = [
    record.category,
    Number.isInteger(record.axes) ? `${record.axes}-axis` : ""
  ].filter(Boolean).join(" ");
  return {
    recordId: record.id,
    domain,
    result: classifyProductTaxonomy({ title, description, manufacturer: record.manufacturer ?? "", model: record.model ?? "", suppliedCategory })
  };
}

export function buildCatalogTaxonomyDryRun({ robotsCatalog, cncCatalog }) {
  const entries = [
    ...(robotsCatalog.records ?? []).map(record => classifyRecord(record, "robotics")),
    ...(cncCatalog.records ?? []).map(record => classifyRecord(record, "cnc"))
  ];
  const categoryCounts = {};
  const axisCounts = {};
  for (const entry of entries) {
    for (const item of entry.result.taxonomyClassifications) {
      categoryCounts[item.id] = (categoryCounts[item.id] ?? 0) + 1;
      axisCounts[item.axis] = (axisCounts[item.axis] ?? 0) + 1;
    }
  }
  return {
    schemaVersion: "1.0.0",
    mode: "read_only_catalog_dry_run",
    taxonomyVersion: entries[0]?.result.taxonomyVersion ?? "2.0.0",
    counts: {
      records: entries.length,
      roboticsRecords: entries.filter(item => item.domain === "robotics").length,
      cncRecords: entries.filter(item => item.domain === "cnc").length,
      classified: entries.filter(item => item.result.status === "classified").length,
      reviewRequired: entries.filter(item => item.result.status === "review_required").length,
      unmatchedRegistryRecords: entries.filter(item => item.result.taxonomyClassifications.length === 0).length
    },
    categoryCounts,
    axisCounts,
    records: entries.map(({ recordId, domain, result }) => ({
      recordId, domain, status: result.status,
      legacyCategories: result.categories.map(item => item.id),
      taxonomyClassifications: result.taxonomyClassifications.map(item => ({
        id: item.id, axis: item.axis, matchedAliases: item.matchedAliases
      })),
      reviewReasons: result.reviewReasons
    })),
    policy: {
      catalogMutationAllowed: false,
      catalogPersistencePerformed: false,
      technicalVerificationPerformed: false,
      publicationEligibilityChanged: false
    }
  };
}

export async function runCatalogTaxonomyDryRun() {
  const [robotsCatalog, cncCatalog] = await Promise.all([
    readFile(new URL("../data/robots.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../data/cnc.json", import.meta.url), "utf8").then(JSON.parse)
  ]);
  return buildCatalogTaxonomyDryRun({ robotsCatalog, cncCatalog });
}

if (process.argv[1] && new URL(import.meta.url).pathname === new URL(`file://${process.argv[1]}`).pathname) {
  const report = await runCatalogTaxonomyDryRun();
  process.stdout.write(JSON.stringify(report, null, 2) + "\\n");
}
