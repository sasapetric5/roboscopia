import { readFile, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

const ID = /^[a-z0-9][a-z0-9-]*$/;
const EXAMPLE_HOSTS = new Set(["example.com", "example.org", "example.net"]);

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function loadModels(root, domain, issues) {
  const directory = join(root, "models");
  let files;
  try {
    files = (await readdir(directory)).filter((name) => name.endsWith(".json")).sort();
  } catch {
    issues.push({ severity: "error", code: "CATALOG_DIRECTORY_MISSING", path: directory, message: `Required ${domain} model directory is missing; cross-catalog checks cannot be considered passed.` });
    return new Map();
  }
  const models = new Map();
  for (const file of files) {
    const path = join(directory, file);
    let model;
    try { model = await readJson(path); }
    catch (error) {
      issues.push({ severity: "error", code: "MODEL_JSON_INVALID", path, message: error.message });
      continue;
    }
    if (!model || typeof model !== "object" || Array.isArray(model)) {
      issues.push({ severity: "error", code: "MODEL_RECORD_INVALID", path, message: "Model must be a JSON object." });
      continue;
    }
    if (typeof model.id !== "string" || !ID.test(model.id) || file !== `${model.id}.json`) {
      issues.push({ severity: "error", code: "MODEL_ID_FILENAME_MISMATCH", path, message: "Model ID must be a stable slug and match its filename." });
      continue;
    }
    if (models.has(model.id)) {
      issues.push({ severity: "error", code: "DUPLICATE_MODEL_ID", path, message: `Duplicate ${domain} model ID: ${model.id}.` });
      continue;
    }
    models.set(model.id, model);
    if (model._sample === true || model.id.startsWith("primer-") || String(model.manufacturerId || "").startsWith("primer-")) {
      issues.push({ severity: "warning", code: "SAMPLE_MODEL_NOT_IMPORTABLE", path, message: "Demonstration/seed model identity must not be imported as a real manufacturer record." });
    }
    if (!Array.isArray(model.sources) || model.sources.length === 0) {
      issues.push({ severity: "warning", code: "MODEL_SOURCES_MISSING", path: `${path}.sources`, message: "Model has no source records; technical claims cannot be evidence-matched." });
    }
    for (const [index, source] of (model.sources || []).entries()) {
      let url;
      try { url = new URL(source.url); } catch { url = null; }
      if (!url || url.protocol !== "https:") {
        issues.push({ severity: "error", code: "SOURCE_URL_INVALID", path: `${path}.sources[${index}].url`, message: "Source must be a valid HTTPS URL." });
      } else if (EXAMPLE_HOSTS.has(url.hostname.toLowerCase())) {
        issues.push({ severity: "warning", code: "PLACEHOLDER_SOURCE_URL", path: `${path}.sources[${index}].url`, message: "Example-domain URL is placeholder data, not usable source evidence." });
      }
    }
  }

  const indexPath = join(root, "index.json");
  try {
    const index = await readJson(indexPath);
    if (!Array.isArray(index.models)) throw new Error("index.models must be an array");
    const indexedIds = index.models.map((item) => item?.id).filter(Boolean).sort();
    const modelIds = [...models.keys()].sort();
    if (JSON.stringify(indexedIds) !== JSON.stringify(modelIds)) {
      issues.push({ severity: "error", code: "STALE_CATALOG_INDEX", path: indexPath, message: "Generated index IDs do not exactly match model files." });
    }
  } catch (error) {
    issues.push({ severity: "warning", code: "CATALOG_INDEX_UNAVAILABLE", path: indexPath, message: error.message });
  }
  return models;
}
function checkRelations(models, robots, cnc, sourceDomain, issues) {
  for (const [id, model] of models) {
    for (const [index, relation] of (model.relatedModels || []).entries()) {
      const path = `${sourceDomain}:${id}.relatedModels[${index}]`;
      const targetType = relation?.type;
      const targets = targetType === "robot" ? robots : targetType === "cnc" ? cnc : null;
      if (!targets || typeof relation.id !== "string" || !relation.id || typeof relation.relation !== "string" || !relation.relation) {
        issues.push({ severity: "error", code: "RELATION_SHAPE_INVALID", path, message: "Relationship requires type=robot|cnc, a target ID and a relation label." });
      } else if (!targets.has(relation.id)) {
        issues.push({ severity: "error", code: "RELATION_TARGET_MISSING", path, message: `Referenced ${targetType} model "${relation.id}" does not resolve.` });
      }
    }
  }
}
export async function auditKnowledgeBaseArchives({ robotsDir, cncDir, mediaFile }) {
  const issues = [];
  const robotsRoot = resolve(robotsDir);
  const cncRoot = resolve(cncDir);
  const [robots, cnc] = await Promise.all([
    loadModels(robotsRoot, "robot", issues),
    loadModels(cncRoot, "cnc", issues)
  ]);

  for (const [domain, root] of [["robot", robotsRoot], ["cnc", cncRoot]]) {
    try {
      const file = await readJson(join(root, "manufacturers.json"));
      const manufacturers = Array.isArray(file) ? file : file.manufacturers;
      if (!Array.isArray(manufacturers)) throw new Error("manufacturers must be an array");
      const ids = new Set(manufacturers.map((item) => item?.id).filter(Boolean));
      const models = domain === "robot" ? robots : cnc;
      for (const [id, model] of models) {
        if (!ids.has(model.manufacturerId)) {
          issues.push({ severity: "error", code: "MANUFACTURER_REFERENCE_MISSING", path: `${domain}:${id}.manufacturerId`, message: `Manufacturer "${model.manufacturerId ?? ""}" does not resolve.` });
        }
      }
    } catch (error) {
      issues.push({ severity: "error", code: "MANUFACTURER_CATALOG_INVALID", path: join(root, "manufacturers.json"), message: error.message });
    }
  }

  checkRelations(robots, robots, cnc, "robot", issues);
  checkRelations(cnc, robots, cnc, "cnc", issues);

  if (mediaFile) {
    try {
      const data = await readJson(resolve(mediaFile));
      if (!Array.isArray(data.media)) throw new Error("media must be an array");
      const mediaIds = new Set();
      for (const [index, item] of data.media.entries()) {
        const path = `media[${index}]`;
        if (!item?.id || mediaIds.has(item.id)) {
          issues.push({ severity: "error", code: "MEDIA_ID_MISSING_OR_DUPLICATE", path, message: "Media ID must be present and unique." });
        }
        mediaIds.add(item?.id);
        const entities = item?.entityType === "robot" ? robots : item?.entityType === "cnc" ? cnc : null;
        if (!entities) {
          issues.push({ severity: "error", code: "MEDIA_ENTITY_TYPE_INVALID", path: `${path}.entityType`, message: "Media entityType must be robot or cnc." });
        } else if (!entities.has(item.entityId)) {
          issues.push({ severity: "error", code: "MEDIA_ENTITY_REFERENCE_MISSING", path: `${path}.entityId`, message: `Referenced ${item.entityType} model "${item.entityId ?? ""}" does not resolve.` });
        }
        if (item.published === true && ["unknown", "restricted", "permission_not_confirmed"].includes(item.rightsStatus)) {
          issues.push({ severity: "error", code: "UNCLEARED_MEDIA_PUBLISHED", path, message: "Unknown, restricted or unconfirmed media rights cannot be published." });
        }
        if (["own", "licensed", "permission_granted"].includes(item.rightsStatus)) {
          const hasEvidence = Boolean(item.rightsEvidence?.evidenceUrl || item.rightsEvidence?.documentId || item.license?.evidenceUrl);
          if (!hasEvidence) {
            issues.push({ severity: "warning", code: "MEDIA_RIGHTS_EVIDENCE_MISSING", path, message: "A declared rights status is not proof by itself; attach a rights evidence URL or document ID before production migration." });
          }
          if (!Array.isArray(item.permittedUse) || item.permittedUse.length === 0) {
            issues.push({ severity: "warning", code: "MEDIA_PERMITTED_USE_MISSING", path, message: "Permitted use is not explicitly enumerated." });
          }
        }
        if (item._sample === true) {
          issues.push({ severity: "warning", code: "SAMPLE_MEDIA_RECORD", path, message: "Sample media metadata must be reviewed before migration." });
        }
      }
    } catch (error) {
      issues.push({ severity: "error", code: "MEDIA_REGISTRY_INVALID", path: resolve(mediaFile), message: error.message });
    }
  }

  const counts = {
    errors: issues.filter((item) => item.severity === "error").length,
    warnings: issues.filter((item) => item.severity === "warning").length
  };
  return {
    reportVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    mode: "read_only",
    catalogs: { robots: robots.size, cnc: cnc.size },
    counts,
    status: counts.errors ? "failed" : counts.warnings ? "review_required" : "passed",
    importEligible: counts.errors === 0 && counts.warnings === 0,
    canonicalCatalogMutated: false,
    issues
  };
}

async function main() {
  const args = process.argv.slice(2);
  const value = (name) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : null;
  };
  const robotsDir = value("--robots-dir");
  const cncDir = value("--cnc-dir");
  const mediaFile = value("--media-file");
  if (!robotsDir || !cncDir) {
    process.stderr.write("Usage: node scripts/knowledge-base-archive-audit.mjs --robots-dir <data/robots> --cnc-dir <data/cnc> [--media-file <data/media/media.json>] [--json]\n");
    process.exitCode = 2;
    return;
  }
  const report = await auditKnowledgeBaseArchives({ robotsDir, cncDir, mediaFile });
  process.stdout.write(args.includes("--json") ? `${JSON.stringify(report, null, 2)}\n` : `Archive integration audit: ${report.status}\nRobots: ${report.catalogs.robots}; CNC: ${report.catalogs.cnc}\nErrors: ${report.counts.errors}; warnings: ${report.counts.warnings}\n${report.issues.map((item) => `[${item.severity}] ${item.code} — ${item.path}: ${item.message}`).join("\n")}\n`);
  if (report.status === "failed") process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 2; });
}
