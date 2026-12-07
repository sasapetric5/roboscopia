import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REVIEW_STATUSES = new Set([
  "not_reviewed", "in_review", "reviewed_restrictions_identified",
  "verified", "rejected", "outdated"
]);
const AUTHORITY_TIERS = new Set([
  "manufacturer_primary", "independent_primary",
  "third_party_secondary", "third_party", "unknown"
]);
const REDISTRIBUTION = new Set([
  "permitted", "not_permitted", "unknown",
  "permitted_with_attribution_sharealike_for_text_images"
]);

function add(issues, severity, code, path, message) {
  issues.push({ severity, code, path, message });
}
function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function parseHttps(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    return url;
  } catch { return null; }
}
function domainMatches(host, domain) {
  const h = String(host || "").toLowerCase();
  const d = String(domain || "").toLowerCase().replace(/^\.+|\.+$/g, "");
  return Boolean(d) && (h === d || h.endsWith("." + d));
}

/**
 * Read-only canonical Source Registry audit.
 * Validates registry metadata and rights-state consistency; never fetches URLs,
 * grants permissions, changes source statuses, or mutates the supplied data.
 */
export function auditSourceRegistry(database) {
  const issues = [];
  if (!database || typeof database !== "object" || Array.isArray(database)) {
    add(issues, "error", "INVALID_DATABASE_ROOT", "$", "Database root must be an object.");
    return summarize([], issues);
  }
  if (!Array.isArray(database.sources)) {
    add(issues, "error", "INVALID_SOURCE_COLLECTION", "sources", "Canonical sources must be an array.");
    return summarize([], issues);
  }

  const seenIds = new Map();
  const seenUrls = new Map();
  for (let i = 0; i < database.sources.length; i++) {
    const source = database.sources[i];
    const path = "sources[" + i + "]";
    if (!source || typeof source !== "object" || Array.isArray(source)) {
      add(issues, "error", "INVALID_SOURCE_RECORD", path, "Source record must be an object.");
      continue;
    }

    const id = source.id;
    if (typeof id !== "string" || !/^src-[0-9]{4,}$/.test(id)) {
      add(issues, "error", "INVALID_SOURCE_ID", path + ".id", "Source ID must match src- followed by at least four digits.");
    } else if (seenIds.has(id)) {
      add(issues, "error", "DUPLICATE_SOURCE_ID", path + ".id", "Duplicate canonical source ID: " + id + ".");
    } else seenIds.set(id, i);

    for (const field of ["label", "sourceType"]) {
      if (typeof source[field] !== "string" || !source[field].trim())
        add(issues, "error", "MISSING_SOURCE_METADATA", path + "." + field, field + " must be a non-empty string.");
    }

    const sourceUrl = parseHttps(source.url);
    if (!sourceUrl) {
      add(issues, "error", "INVALID_SOURCE_URL", path + ".url", "Canonical source URL must be HTTPS and contain no embedded credentials.");
    } else {
      const normalized = sourceUrl.href;
      if (seenUrls.has(normalized))
        add(issues, "warning", "DUPLICATE_SOURCE_URL", path + ".url", "URL is already registered by " + seenUrls.get(normalized) + "; assess whether this is a duplicate record or a distinct revision.");
      else seenUrls.set(normalized, id || path);
      if (!domainMatches(sourceUrl.hostname, source.domain))
        add(issues, "error", "SOURCE_DOMAIN_MISMATCH", path + ".domain", "Declared domain must match the source URL host or be its parent domain.");
    }

    if (source.canonicalUrl !== undefined) {
      const canonical = parseHttps(source.canonicalUrl);
      if (!canonical)
        add(issues, "error", "INVALID_CANONICAL_URL", path + ".canonicalUrl", "Canonical URL, when present, must be HTTPS and contain no embedded credentials.");
      else if (!domainMatches(canonical.hostname, source.domain))
        add(issues, "error", "CANONICAL_DOMAIN_MISMATCH", path + ".canonicalUrl", "Canonical URL host must match the declared source domain.");
    }

    if (!AUTHORITY_TIERS.has(source.authorityTier))
      add(issues, "error", "INVALID_AUTHORITY_TIER", path + ".authorityTier", "Unknown authority tier.");
    if (!REVIEW_STATUSES.has(source.reviewStatus))
      add(issues, "error", "INVALID_REVIEW_STATUS", path + ".reviewStatus", "Unknown source review status.");
    if (!validDate(source.firstRecordedAt))
      add(issues, "error", "INVALID_FIRST_RECORDED_DATE", path + ".firstRecordedAt", "firstRecordedAt must be a real calendar date in YYYY-MM-DD format.");
    if (source.lastReviewedAt !== null && !validDate(source.lastReviewedAt))
      add(issues, "error", "INVALID_LAST_REVIEWED_DATE", path + ".lastReviewedAt", "lastReviewedAt must be null or a real calendar date in YYYY-MM-DD format.");

    const reviewedStatuses = new Set(["reviewed_restrictions_identified", "verified", "rejected", "outdated"]);
    if (source.reviewStatus === "not_reviewed") {
      if (source.lastReviewedAt !== null)
        add(issues, "error", "UNREVIEWED_SOURCE_HAS_REVIEW_DATE", path + ".lastReviewedAt", "A not_reviewed source must have lastReviewedAt=null.");
      if (source.rights !== undefined && source.rights !== null)
        add(issues, "error", "UNREVIEWED_SOURCE_HAS_RIGHTS_DECISION", path + ".rights", "Rights decisions cannot be attached to a source marked not_reviewed.");
      add(issues, "warning", "SOURCE_NOT_REVIEWED", path + ".reviewStatus", "Source origin and rights have not yet been reviewed.");
    }

    if (source.reviewStatus === "in_review" && source.lastReviewedAt !== null)
      add(issues, "warning", "IN_REVIEW_HAS_PRIOR_REVIEW_DATE", path + ".lastReviewedAt", "An in_review source retains a prior review date; confirm that this is intentional.");

    if (reviewedStatuses.has(source.reviewStatus)) {
      if (!source.rights || typeof source.rights !== "object" || Array.isArray(source.rights)) {
        add(issues, "error", "REVIEWED_SOURCE_MISSING_RIGHTS", path + ".rights", "A reviewed source requires an explicit rights decision record.");
      } else {
        const rights = source.rights;
        for (const field of ["status", "reviewedBy", "basis"]) {
          if (typeof rights[field] !== "string" || !rights[field].trim())
            add(issues, "error", "INCOMPLETE_RIGHTS_REVIEW", path + ".rights." + field, field + " is required for a reviewed source.");
        }
        if (typeof rights.processingPermitted !== "boolean")
          add(issues, "error", "INVALID_PROCESSING_PERMISSION", path + ".rights.processingPermitted", "Processing permission must be explicitly true or false.");
        if (typeof rights.automatedAccessPermitted !== "boolean")
          add(issues, "error", "INVALID_AUTOMATED_ACCESS_PERMISSION", path + ".rights.automatedAccessPermitted", "Automated access permission must be explicitly true or false.");
        if (!REDISTRIBUTION.has(rights.redistributionPermitted))
          add(issues, "error", "INVALID_REDISTRIBUTION_PERMISSION", path + ".rights.redistributionPermitted", "Redistribution permission must be explicit and use a supported scoped value.");
        if (rights.publicDisplayPermitted !== undefined && !REDISTRIBUTION.has(rights.publicDisplayPermitted))
          add(issues, "error", "INVALID_PUBLIC_DISPLAY_PERMISSION", path + ".rights.publicDisplayPermitted", "Public-display permission must be explicit and use a supported scoped value.");
        if (!validDate(rights.reviewedAt))
          add(issues, "error", "INVALID_RIGHTS_REVIEW_DATE", path + ".rights.reviewedAt", "Rights review date must be a real YYYY-MM-DD calendar date.");
        if (validDate(source.lastReviewedAt) && validDate(rights.reviewedAt) && source.lastReviewedAt !== rights.reviewedAt)
          add(issues, "warning", "REVIEW_DATE_MISMATCH", path, "Source and rights review dates differ; verify the intended review history.");
      }
    }

    if (source.reviewStatus === "reviewed_restrictions_identified")
      add(issues, "warning", "SOURCE_RESTRICTIONS_IDENTIFIED", path + ".reviewStatus", "Restrictions are documented; the recorded next action must be completed before restricted operations.");
    if (source.reviewStatus === "verified" && !["manufacturer_primary", "independent_primary"].includes(source.authorityTier))
      add(issues, "error", "VERIFIED_NON_PRIMARY_SOURCE", path + ".authorityTier", "Only primary sources may use the verified status.");

    if (source.reviewedAt !== undefined && !validDate(source.reviewedAt))
      add(issues, "error", "INVALID_SOURCE_REVIEW_DATE", path + ".reviewedAt", "Top-level reviewedAt must be a real YYYY-MM-DD date.");
    if (source.reviewedBy !== undefined && (typeof source.reviewedBy !== "string" || !source.reviewedBy.trim()))
      add(issues, "error", "INVALID_SOURCE_REVIEWER", path + ".reviewedBy", "Top-level reviewedBy must be a non-empty string.");
    if (source.reviewNote !== undefined && (typeof source.reviewNote !== "string" || !source.reviewNote.trim()))
      add(issues, "error", "INVALID_SOURCE_REVIEW_NOTE", path + ".reviewNote", "Top-level reviewNote must be a non-empty string.");
  }
  return summarize(database.sources, issues);
}

function summarize(sources, issues) {
  const counts = {
    error: issues.filter(x => x.severity === "error").length,
    warning: issues.filter(x => x.severity === "warning").length,
    info: issues.filter(x => x.severity === "info").length
  };
  const byReviewStatus = {};
  const byAuthorityTier = {};
  for (const source of sources) {
    const review = source?.reviewStatus ?? "invalid";
    const authority = source?.authorityTier ?? "unknown";
    byReviewStatus[review] = (byReviewStatus[review] || 0) + 1;
    byAuthorityTier[authority] = (byAuthorityTier[authority] || 0) + 1;
  }
  return {
    schemaVersion: "1.0.0",
    status: counts.error ? "failed" : counts.warning ? "review_required" : "passed",
    readOnly: true,
    networkAccess: false,
    catalogMutation: false,
    automaticApproval: false,
    sourceCount: sources.length,
    counts,
    byReviewStatus,
    byAuthorityTier,
    issues
  };
}

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const databasePath = resolve(args.find((x, i) => args[i - 1] === "--database") || "data/robots.json");
  const database = JSON.parse(await readFile(databasePath, "utf8"));
  const report = auditSourceRegistry(database);
  process.stdout.write(json ? JSON.stringify(report, null, 2) + "\n" :
    "Source Registry Audit: " + report.status + "\n" +
    "Sources: " + report.sourceCount + "\n" +
    "Errors: " + report.counts.error + "; warnings: " + report.counts.warning + "\n" +
    Object.entries(report.byReviewStatus).map(([key, value]) => key + ": " + value).join("\n") + "\n" +
    report.issues.map(x => x.severity.toUpperCase() + " " + x.code + " " + x.path + ": " + x.message).join("\n") + "\n");
  if (report.counts.error) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(error => { process.stderr.write("Source Registry audit failed: " + error.message + "\n"); process.exitCode = 2; });
