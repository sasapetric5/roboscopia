import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Read-only integration contract audit for Components/Intelligence.
 * Canonical robot identity and sources remain owned by data/robots.json.
 * CNC references resolve against the canonical data/cnc.json database when supplied.
 * This audit never fetches URLs, mutates catalog data, or changes verification.
 */
export function auditComponentsIntelligenceIntegration({
  robotDatabase,
  componentManifest = { components: [] },
  cncDatabase = null
}) {
  const issues = [];
  const add = (severity, code, path, message) => issues.push({ severity, code, path, message });
  const validObject = value => value && typeof value === "object" && !Array.isArray(value);

  if (!validObject(robotDatabase)) {
    add("error", "INVALID_ROBOT_DATABASE", "robotDatabase", "Canonical robot database must be an object.");
  }
  const records = Array.isArray(robotDatabase?.records) ? robotDatabase.records : [];
  const sourceRecords = Array.isArray(robotDatabase?.sources) ? robotDatabase.sources : [];
  if (!Array.isArray(robotDatabase?.records))
    add("error", "MISSING_ROBOT_RECORDS", "robotDatabase.records", "Canonical robot records must be an array.");
  if (!Array.isArray(robotDatabase?.sources))
    add("error", "MISSING_SOURCE_REGISTRY", "robotDatabase.sources", "Canonical Source Registry must be an array.");

  const modelIds = new Set();
  for (const [index, record] of records.entries()) {
    if (!validObject(record) || typeof record.id !== "string" || !record.id.trim()) {
      add("error", "INVALID_CANONICAL_MODEL_ID", `robotDatabase.records[${index}].id`, "Every canonical robot record requires a non-empty stable ID.");
      continue;
    }
    if (modelIds.has(record.id))
      add("error", "DUPLICATE_CANONICAL_MODEL_ID", `robotDatabase.records[${index}].id`, `Duplicate canonical robot ID: ${record.id}.`);
    modelIds.add(record.id);
  }

  const sourceIds = new Set();
  for (const [index, source] of sourceRecords.entries()) {
    if (!validObject(source) || typeof source.id !== "string" || !source.id.trim()) {
      add("error", "INVALID_CANONICAL_SOURCE_ID", `robotDatabase.sources[${index}].id`, "Every canonical source requires a non-empty stable ID.");
      continue;
    }
    if (sourceIds.has(source.id))
      add("error", "DUPLICATE_CANONICAL_SOURCE_ID", `robotDatabase.sources[${index}].id`, `Duplicate canonical source ID: ${source.id}.`);
    sourceIds.add(source.id);
    try {
      const url = new URL(source.url);
      if (url.hostname === "example.com" || url.hostname.endsWith(".example.com"))
        add("error", "PLACEHOLDER_CANONICAL_SOURCE", `robotDatabase.sources[${index}].url`, "Placeholder example.com sources cannot be used for integration.");
    } catch {
      add("error", "INVALID_CANONICAL_SOURCE_URL", `robotDatabase.sources[${index}].url`, "Canonical source URL must be an absolute URL.");
    }
  }

  for (const [recordIndex, record] of records.entries()) {
    if (!Array.isArray(record?.specifications)) continue;
    for (const [specIndex, spec] of record.specifications.entries()) {
      if (!spec?.sourceId) {
        add("warning", "ROBOT_SPEC_MISSING_SOURCE_ID", `robotDatabase.records[${recordIndex}].specifications[${specIndex}].sourceId`, "Specification has no normalized Source Registry reference.");
        continue;
      }
      if (!sourceIds.has(spec.sourceId))
        add("error", "UNKNOWN_ROBOT_SPEC_SOURCE", `robotDatabase.records[${recordIndex}].specifications[${specIndex}].sourceId`, `Unknown source ID: ${spec.sourceId}.`);
      if (spec.provenance?.sourceId && spec.provenance.sourceId !== spec.sourceId)
        add("error", "SPEC_PROVENANCE_SOURCE_MISMATCH", `robotDatabase.records[${recordIndex}].specifications[${specIndex}].provenance.sourceId`, "Specification and provenance source IDs must match.");
    }
  }

  const components = componentManifest?.components;
  if (!validObject(componentManifest) || !Array.isArray(components)) {
    add("error", "INVALID_COMPONENT_MANIFEST", "componentManifest.components", "Component manifest must contain a components array.");
  }

  const componentIds = new Set();
  let cncReferenceCount = 0;
  for (const [index, component] of (Array.isArray(components) ? components : []).entries()) {
    const path = `componentManifest.components[${index}]`;
    if (!validObject(component)) {
      add("error", "INVALID_COMPONENT_RECORD", path, "Component candidate must be an object.");
      continue;
    }
    if (component._sample === true || component.sample === true)
      add("error", "SAMPLE_COMPONENT_IN_PRODUCTION", path, "Sample/demo components are test fixtures only.");
    if (typeof component.id !== "string" || !component.id.trim())
      add("error", "MISSING_COMPONENT_ID", path + ".id", "Component candidate requires a stable ID.");
    else if (componentIds.has(component.id))
      add("error", "DUPLICATE_COMPONENT_ID", path + ".id", `Duplicate component ID: ${component.id}.`);
    else componentIds.add(component.id);

    const modelRef = component.modelRef;
    if (!validObject(modelRef) || !["robot", "cnc"].includes(modelRef.domain) || typeof modelRef.modelId !== "string" || !modelRef.modelId.trim()) {
      add("error", "INVALID_MODEL_REFERENCE", path + ".modelRef", "modelRef must be { domain: robot|cnc, modelId: non-empty string }.");
    } else if (modelRef.domain === "robot") {
      if (!modelIds.has(modelRef.modelId))
        add("error", "UNKNOWN_ROBOT_MODEL_REFERENCE", path + ".modelRef.modelId", `Unknown canonical robot model ID: ${modelRef.modelId}.`);
    } else {
      cncReferenceCount++;
      if (!validObject(cncDatabase) || !Array.isArray(cncDatabase.records)) {
        add("error", "CNC_INTEGRATION_BLOCKED", path + ".modelRef", "Canonical CNC database/schema is not established; CNC model reference is blocked.");
      } else if (!cncDatabase.records.some(record => record?.id === modelRef.modelId)) {
        add("error", "UNKNOWN_CNC_MODEL_REFERENCE", path + ".modelRef.modelId", `Unknown canonical CNC model ID: ${modelRef.modelId}.`);
      }
    }

    if (!Array.isArray(component.sourceIds) || component.sourceIds.length === 0) {
      add("error", "COMPONENT_MISSING_SOURCE_IDS", path + ".sourceIds", "Production component candidates require at least one canonical sourceId.");
    } else {
      for (const [sourceIndex, sourceId] of component.sourceIds.entries()) {
        if (typeof sourceId !== "string" || !sourceIds.has(sourceId))
          add("error", "UNKNOWN_COMPONENT_SOURCE", `${path}.sourceIds[${sourceIndex}]`, `Unknown canonical source ID: ${String(sourceId)}.`);
      }
    }

    for (const [sourceIndex, sourceUrl] of (Array.isArray(component.sourceUrls) ? component.sourceUrls : []).entries()) {
      try {
        const url = new URL(sourceUrl);
        if (url.hostname === "example.com" || url.hostname.endsWith(".example.com"))
          add("error", "PLACEHOLDER_COMPONENT_SOURCE", `${path}.sourceUrls[${sourceIndex}]`, "Placeholder example.com URLs are not production evidence.");
      } catch {
        add("error", "INVALID_COMPONENT_SOURCE_URL", `${path}.sourceUrls[${sourceIndex}]`, "Component source URL must be absolute when supplied.");
      }
    }
  }

  if (Array.isArray(components) && components.length === 0)
    add("warning", "NO_COMPONENT_CANDIDATES", "componentManifest.components", "No real component candidates were supplied; structural checks passed but component integration is not demonstrated.");

  const errors = issues.filter(issue => issue.severity === "error").length;
  const warnings = issues.filter(issue => issue.severity === "warning").length;
  const cncStatus = validObject(cncDatabase) && Array.isArray(cncDatabase.records) ? "provided" : "not_established";
  const cncModelIds = new Set((Array.isArray(cncDatabase?.records) ? cncDatabase.records : []).map(record => record?.id).filter(id => typeof id === "string"));
  return {
    schemaVersion: "1.0.0",
    status: errors ? "blocked" : warnings ? "review_required" : "passed",
    readOnly: true,
    networkAccess: false,
    catalogMutation: false,
    automaticApproval: false,
    canonicalRobotModels: modelIds.size,
    canonicalSources: sourceIds.size,
    componentCandidates: Array.isArray(components) ? components.length : 0,
    cncCanonicalStatus: cncStatus,
    canonicalCncModels: cncModelIds.size,
    cncReferences: cncReferenceCount,
    counts: { error: errors, warning: warnings },
    issues
  };
}

async function main() {
  const args = process.argv.slice(2);
  const valueAfter = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : null; };
  const robotPath = resolve(valueAfter("--robots") || "data/robots.json");
  const componentValue = valueAfter("--components");
  const componentPath = componentValue ? resolve(componentValue) : null;
  const cncValue = valueAfter("--cnc");
  const cncPath = resolve(cncValue || "data/cnc.json");
  const json = args.includes("--json");
  const robotDatabase = JSON.parse(await readFile(robotPath, "utf8"));
  const componentManifest = componentPath ? JSON.parse(await readFile(componentPath, "utf8")) : { components: [] };
  const cncDatabase = JSON.parse(await readFile(cncPath, "utf8"));
  const report = auditComponentsIntelligenceIntegration({ robotDatabase, componentManifest, cncDatabase });
  process.stdout.write(json ? JSON.stringify(report, null, 2) + "\n" :
    `Components/Intelligence integration: ${report.status}\nRobots: ${report.canonicalRobotModels}; sources: ${report.canonicalSources}; component candidates: ${report.componentCandidates}\nCNC canonical status: ${report.cncCanonicalStatus}\nErrors: ${report.counts.error}; warnings: ${report.counts.warning}\n` +
    report.issues.map(issue => `${issue.severity.toUpperCase()} ${issue.code} ${issue.path}: ${issue.message}`).join("\n") + "\n");
  if (report.counts.error) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(error => { process.stderr.write("Components/Intelligence integration audit failed: " + error.message + "\n"); process.exitCode = 2; });
