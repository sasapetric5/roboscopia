import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_MAX_AGE_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

function parseTimestamp(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

/**
 * Metadata-only freshness planner. It never treats a document's publication or
 * revision date as the date on which Roboscopia last checked the source.
 * It makes no network requests and cannot grant rights or mutate catalog data.
 */
export function buildDocumentFreshnessReport({
  documentRegistry, now = new Date().toISOString(), maxAgeDays = DEFAULT_MAX_AGE_DAYS
} = {}) {
  if (!Array.isArray(documentRegistry?.sources)) {
    throw new TypeError("CANONICAL_DOCUMENT_REGISTRY_REQUIRED");
  }
  const nowMs = parseTimestamp(now);
  if (nowMs === null) throw new TypeError("VALID_NOW_TIMESTAMP_REQUIRED");
  if (!Number.isInteger(maxAgeDays) || maxAgeDays < 1 || maxAgeDays > 3650) {
    throw new RangeError("MAX_AGE_DAYS_OUT_OF_RANGE");
  }

  const items = documentRegistry.sources.map((document) => {
    const lastCheckedAt = document?.lastCheckedAt ?? null;
    const revisionDate = document?.revisionDate ?? null;
    const publishedAt = document?.publishedAt ?? null;
    let status;
    let ageDays = null;
    let reasonCode = null;
    let retryQueueEligible = false;

    if (lastCheckedAt === null) {
      status = "UNKNOWN_NOT_CHECKED";
      reasonCode = "LAST_CHECK_TIMESTAMP_NOT_RECORDED";
      retryQueueEligible = true;
    } else {
      const checkedMs = parseTimestamp(lastCheckedAt);
      if (checkedMs === null) {
        status = "INVALID_CHECK_TIMESTAMP";
        reasonCode = "LAST_CHECK_TIMESTAMP_INVALID";
      } else if (checkedMs > nowMs) {
        status = "FUTURE_CHECK_TIMESTAMP";
        reasonCode = "LAST_CHECK_TIMESTAMP_IN_FUTURE";
      } else {
        ageDays = Math.floor((nowMs - checkedMs) / DAY_MS);
        if (ageDays > maxAgeDays) {
          status = "STALE_CHECK_DUE";
          reasonCode = "LAST_CHECK_EXCEEDS_MAX_AGE";
          retryQueueEligible = true;
        } else {
          status = "CURRENT";
        }
      }
    }

    return {
      documentId: document?.id ?? null,
      canonicalSourceId: document?.canonicalSourceId ?? null,
      modelIds: Array.isArray(document?.modelIds) ? document.modelIds : [],
      status,
      reasonCode,
      lastCheckedAt,
      ageDays,
      maxAgeDays,
      revisionDate,
      publishedAt,
      retryQueueEligible,
      networkCheckPermitted: false,
      humanReviewRequired: false,
      nextAction: retryQueueEligible
        ? "Queue a policy-gated freshness check; do not contact the source until exact source/document access rights and acquisition policy permit it."
        : status === "CURRENT"
          ? "No freshness retry is due; preserve the recorded check timestamp."
          : "Quarantine the invalid timestamp metadata and repair it deterministically; do not infer a replacement date."
    };
  });

  const counts = {};
  for (const item of items) counts[item.status] = (counts[item.status] ?? 0) + 1;
  const retryQueue = items.filter(item => item.retryQueueEligible).map(item => ({
    documentId: item.documentId,
    canonicalSourceId: item.canonicalSourceId,
    modelIds: item.modelIds,
    reasonCode: item.reasonCode,
    retryState: "QUEUED_POLICY_GATED",
    networkCheckPermitted: false,
    humanReviewRequired: false
  }));

  return {
    schemaVersion: "1.0.0",
    reportType: "document_freshness",
    generatedAt: new Date(nowMs).toISOString(),
    maxAgeDays,
    status: items.some(item => item.status === "INVALID_CHECK_TIMESTAMP" || item.status === "FUTURE_CHECK_TIMESTAMP")
      ? "metadata_repair_required" : "completed",
    documentCount: items.length,
    counts,
    retryQueueCount: retryQueue.length,
    items,
    retryQueue,
    policy: {
      metadataOnly: true,
      networkRequestsMade: false,
      downloadsPerformed: false,
      rightsGranted: false,
      catalogMutation: false,
      factualApproval: false,
      publicationAllowed: false,
      revisionDateUsedAsLastCheckedAt: false,
      humanReviewOnlyForUnresolvedExceptions: true
    }
  };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
  };
  const documentPath = resolve(option("--document-registry", "data/evidence-document-registry.json"));
  const now = option("--now", new Date().toISOString());
  const maxAgeDays = Number(option("--max-age-days", String(DEFAULT_MAX_AGE_DAYS)));
  const registry = JSON.parse(await readFile(documentPath, "utf8"));
  const report = buildDocumentFreshnessReport({ documentRegistry: registry, now, maxAgeDays });
  process.stdout.write(args.includes("--json")
    ? JSON.stringify(report, null, 2) + "\n"
    : "Document Freshness: " + report.status + "\n" +
      "Documents: " + report.documentCount + "\n" +
      "Retry queue: " + report.retryQueueCount + "\n" +
      Object.entries(report.counts).map(([key, value]) => key + ": " + value).join("\n") + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    process.stderr.write("Document freshness failed: " + error.message + "\n");
    process.exitCode = 2;
  });
}
