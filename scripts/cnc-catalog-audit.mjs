import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const object = value => value && typeof value === "object" && !Array.isArray(value);
const allowedStatuses = new Set(["source_linked_unverified", "verified", "conflicting", "outdated", "missing_source", "rejected"]);

export function auditCncCatalog({ cncDatabase, sourceDatabase }) {
  const issues = [];
  const add = (severity, code, path, message) => issues.push({ severity, code, path, message });
  if (!object(cncDatabase)) add("error", "INVALID_CNC_DATABASE", "cncDatabase", "CNC database must be an object.");
  if (cncDatabase?.schemaVersion !== "1.0.0") add("error", "CNC_SCHEMA_VERSION_UNSUPPORTED", "schemaVersion", "Expected CNC schemaVersion 1.0.0.");
  if (!Array.isArray(cncDatabase?.manufacturers)) add("error", "CNC_MANUFACTURERS_MISSING", "manufacturers", "manufacturers must be an array.");
  if (!Array.isArray(cncDatabase?.records)) add("error", "CNC_RECORDS_MISSING", "records", "records must be an array.");
  const sharedSources = Array.isArray(sourceDatabase?.sources) ? sourceDatabase.sources : [];
  const sourceIds = new Set();
  for (const [i, source] of sharedSources.entries()) {
    if (!object(source) || typeof source.id !== "string" || !source.id.trim()) add("error", "SHARED_SOURCE_ID_INVALID", `sourceDatabase.sources[${i}].id`, "Shared source requires a stable ID.");
    else if (sourceIds.has(source.id)) add("error", "SHARED_SOURCE_ID_DUPLICATE", `sourceDatabase.sources[${i}].id`, `Duplicate shared source ID: ${source.id}.`);
    else sourceIds.add(source.id);
    try {
      const url = new URL(source.url);
      if (url.protocol !== "https:" || ["example.com", "example.org", "example.net"].includes(url.hostname)) throw new Error();
    } catch { add("error", "SHARED_SOURCE_URL_INVALID", `sourceDatabase.sources[${i}].url`, "Shared source must be a real HTTPS URL, not a placeholder."); }
  }
  const manufacturers = new Map();
  for (const [i, manufacturer] of (Array.isArray(cncDatabase?.manufacturers) ? cncDatabase.manufacturers : []).entries()) {
    if (!object(manufacturer) || typeof manufacturer.id !== "string" || !manufacturer.id.trim() || typeof manufacturer.name !== "string" || !manufacturer.name.trim()) {
      add("error", "CNC_MANUFACTURER_INVALID", `manufacturers[${i}]`, "Manufacturer requires stable ID and name."); continue;
    }
    if (manufacturers.has(manufacturer.id)) add("error", "CNC_MANUFACTURER_DUPLICATE", `manufacturers[${i}].id`, `Duplicate manufacturer ID: ${manufacturer.id}.`);
    manufacturers.set(manufacturer.id, manufacturer);
    if (!Array.isArray(manufacturer.sourceIds) || manufacturer.sourceIds.length === 0 || manufacturer.sourceIds.some(id => !sourceIds.has(id)))
      add("error", "CNC_MANUFACTURER_SOURCE_INVALID", `manufacturers[${i}].sourceIds`, "Manufacturer identity must link to at least one shared source.");
  }
  const modelIds = new Set();
  for (const [i, model] of (Array.isArray(cncDatabase?.records) ? cncDatabase.records : []).entries()) {
    const path = `records[${i}]`;
    if (!object(model) || typeof model.id !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(model.id)) {
      add("error", "CNC_MODEL_ID_INVALID", path + ".id", "Model requires a stable lowercase slug ID."); continue;
    }
    if (modelIds.has(model.id)) add("error", "CNC_MODEL_ID_DUPLICATE", path + ".id", `Duplicate CNC model ID: ${model.id}.`);
    modelIds.add(model.id);
    if (!manufacturers.has(model.manufacturerId)) add("error", "CNC_MODEL_MANUFACTURER_MISSING", path + ".manufacturerId", "Model manufacturer does not resolve.");
    if (!model.model || !model.machineType || !model.category) add("error", "CNC_MODEL_IDENTITY_INCOMPLETE", path, "Model, machineType and category are required.");
    if (model.published === true && model.recordStatus !== "verified") add("error", "UNVERIFIED_CNC_MODEL_PUBLISHED", path + ".published", "Only reviewed verified records may be published.");
    if (!Array.isArray(model.sourceIds) || model.sourceIds.length === 0 || model.sourceIds.some(id => !sourceIds.has(id)))
      add("error", "CNC_MODEL_SOURCE_INVALID", path + ".sourceIds", "Model must reference existing shared Source Registry IDs.");
    if (!Array.isArray(model.specifications) || model.specifications.length === 0) add("warning", "CNC_MODEL_SPECS_EMPTY", path + ".specifications", "No source-linked technical specifications are present.");
    for (const [j, spec] of (Array.isArray(model.specifications) ? model.specifications : []).entries()) {
      const p = `${path}.specifications[${j}]`;
      if (!object(spec) || typeof spec.name !== "string" || !("value" in spec) || typeof spec.unit !== "string") {
        add("error", "CNC_SPEC_INVALID", p, "Specification requires name, value and unit."); continue;
      }
      if (!sourceIds.has(spec.sourceId)) add("error", "CNC_SPEC_SOURCE_UNKNOWN", p + ".sourceId", "Specification sourceId does not resolve in shared Source Registry.");
      if (!object(spec.provenance) || spec.provenance.sourceId !== spec.sourceId) add("error", "CNC_SPEC_PROVENANCE_MISMATCH", p + ".provenance", "Specification provenance must point to the same sourceId.");
      if (!allowedStatuses.has(spec.provenance?.verificationStatus)) add("error", "CNC_SPEC_STATUS_INVALID", p + ".provenance.verificationStatus", "Unsupported verification status.");
      if (spec.provenance?.verificationStatus === "verified" && sourceDatabase?.sources?.find(s => s.id === spec.sourceId)?.reviewStatus !== "verified")
        add("error", "CNC_SPEC_VERIFICATION_UNSUPPORTED", p + ".provenance.verificationStatus", "A verified claim cannot rely on a source that is not reviewed as verified.");
    }
    if (model.recordStatus === "candidate" || model.published !== true) add("warning", "CNC_MODEL_REVIEW_PENDING", path, "Candidate/unpublished CNC record is retained for review and is not publication-ready.");
  }
  const errors = issues.filter(x => x.severity === "error").length;
  const warnings = issues.filter(x => x.severity === "warning").length;
  return { schemaVersion:"1.0.0", status: errors ? "blocked" : warnings ? "review_required" : "passed", readOnly:true, catalogMutation:false, automaticApproval:false, manufacturers:manufacturers.size, models:modelIds.size, sharedSources:sourceIds.size, counts:{error:errors,warning:warnings}, issues };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = name => { const i=args.indexOf(name); return i>=0 && args[i+1] && !args[i+1].startsWith("--") ? args[i+1] : null; };
  const cncPath=resolve(flag("--cnc") || "data/cnc.json");
  const sourcePath=resolve(flag("--sources") || "data/robots.json");
  const report=auditCncCatalog({cncDatabase:JSON.parse(await readFile(cncPath,"utf8")),sourceDatabase:JSON.parse(await readFile(sourcePath,"utf8"))});
  process.stdout.write(args.includes("--json") ? JSON.stringify(report,null,2)+"\\n" : `CNC catalog audit: ${report.status}\\nModels: ${report.models}; manufacturers: ${report.manufacturers}; shared sources: ${report.sharedSources}\\nErrors: ${report.counts.error}; warnings: ${report.counts.warning}\\n` + report.issues.map(x=>`${x.severity.toUpperCase()} ${x.code} ${x.path}: ${x.message}`).join("\\n")+"\\n");
  if(report.counts.error) process.exitCode=1;
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) main().catch(error=>{process.stderr.write(error.message+"\\n");process.exitCode=2;});
