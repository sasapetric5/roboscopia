import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REVIEWED_RESTRICTIONS = "reviewed_restrictions_identified";

function assertInput(database) {
  if (!database || typeof database !== "object" || Array.isArray(database)) {
    throw new TypeError("Canonical database must be an object.");
  }
  if (!Array.isArray(database.sources) || !Array.isArray(database.records)) {
    throw new TypeError("Canonical database must contain sources and records arrays.");
  }
}

function assertCanonicalSourceLinks(database) {
  const sourceById = new Map();
  for (const [index, source] of database.sources.entries()) {
    if (!source || typeof source.id !== "string" || !source.id.trim()) {
      throw new TypeError("Invalid source record at index " + index + ".");
    }
    if (sourceById.has(source.id)) {
      throw new TypeError("Duplicate canonical source ID: " + source.id + ".");
    }
    sourceById.set(source.id, source);
  }

  for (const record of database.records) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      throw new TypeError("Invalid catalog record.");
    }
    if (record.specifications !== undefined && !Array.isArray(record.specifications)) {
      throw new TypeError("Invalid specifications array for record " + (record.id ?? "unknown") + ".");
    }
    for (const spec of record.specifications ?? []) {
      const topLevelId = spec?.sourceId ?? null;
      const provenanceId = spec?.provenance?.sourceId ?? null;
      if (topLevelId && provenanceId && topLevelId !== provenanceId) {
        throw new TypeError("Conflicting source IDs for " + (record.id ?? "unknown") + "/" +
          (spec.name ?? "unnamed specification") + ".");
      }
      const sourceId = topLevelId ?? provenanceId;
      if (!sourceId || !sourceById.has(sourceId)) {
        throw new TypeError("Unregistered or missing source ID for " + (record.id ?? "unknown") + "/" +
          (spec?.name ?? "unnamed specification") + ".");
      }
      const canonicalUrl = sourceById.get(sourceId).url;
      if (spec.source && canonicalUrl && spec.source !== canonicalUrl) {
        throw new TypeError("Source URL does not match canonical registry for " +
          (record.id ?? "unknown") + "/" + (spec.name ?? "unnamed specification") + ".");
      }
    }
  }
}

function classifySource(source) {
  if (source.reviewStatus === "not_reviewed" || source.reviewStatus === "in_review") {
    return {
      state: "human_rights_review_required",
      processingAllowedByRegistry: false,
      automatedAccessAllowedByRegistry: false,
      nextAction: "Complete a documented human rights and source review. Do not infer permission from a public URL or manufacturer domain."
    };
  }

  if (source.reviewStatus === REVIEWED_RESTRICTIONS) {
    return {
      state: "restricted_pending_permission_or_alternative",
      processingAllowedByRegistry: source.rights?.processingPermitted === true,
      automatedAccessAllowedByRegistry: source.rights?.automatedAccessPermitted === true,
      nextAction: source.rights?.nextAction ??
        "Resolve the documented restriction with written permission or a clearly permitted alternative before the restricted operation."
    };
  }

  if (source.reviewStatus === "verified") {
    const processing = source.rights?.processingPermitted === true;
    const automated = source.rights?.automatedAccessPermitted === true;
    return {
      state: !processing ? "verified_source_processing_not_permitted"
        : automated ? "scoped_processing_and_automated_access_permitted"
          : "scoped_processing_manual_acquisition_only",
      processingAllowedByRegistry: processing,
      automatedAccessAllowedByRegistry: automated,
      nextAction: !processing
        ? "Do not process this source under the current registry decision."
        : automated
          ? "Operate only within the exact documented rights scope and preserve acquisition provenance."
          : "Use only a separately authorized/manual acquisition path. Automated retrieval is not permitted."
    };
  }

  return {
    state: "human_status_resolution_required",
    processingAllowedByRegistry: false,
    automatedAccessAllowedByRegistry: false,
    nextAction: "Resolve the source status with a documented human decision before any operation."
  };
}

/**
 * Builds a read-only, claim-impact-ranked queue for human Source Registry review.
 * It never fetches URLs, changes rights, grants permissions, or mutates catalog data.
 */
export function buildSourceRightsReviewQueue(database, generatedAt = new Date().toISOString()) {
  assertInput(database);
  assertCanonicalSourceLinks(database);
  const sources = database.sources.map((source, index) => {
    if (!source || typeof source !== "object" || Array.isArray(source) ||
        typeof source.id !== "string" || !source.id.trim()) {
      throw new TypeError("Invalid source record at index " + index + ".");
    }
    const linkedClaims = [];
    for (const record of database.records) {
      for (const spec of record?.specifications ?? []) {
        const sourceId = spec?.sourceId ?? spec?.provenance?.sourceId ?? null;
        if (sourceId !== source.id) continue;
        linkedClaims.push({
          modelId: record.id ?? null,
          model: record.model ?? record.name ?? record.id ?? null,
          specification: spec.name ?? null,
          value: spec.value ?? null,
          unit: spec.unit ?? null,
          configurationId: spec.provenance?.configurationId ?? null,
          verificationStatus: spec.provenance?.verificationStatus ?? "missing_provenance"
        });
      }
    }
    const decision = classifySource(source);
    return {
      sourceId: source.id,
      label: source.label ?? null,
      url: source.url ?? null,
      domain: source.domain ?? null,
      authorityTier: source.authorityTier ?? "unknown",
      reviewStatus: source.reviewStatus ?? "unknown",
      rightsDecision: source.rights ? {
        status: source.rights.status ?? null,
        processingPermitted: source.rights.processingPermitted ?? null,
        automatedAccessPermitted: source.rights.automatedAccessPermitted ?? null,
        redistributionPermitted: source.rights.redistributionPermitted ?? null,
        publicDisplayPermitted: source.rights.publicDisplayPermitted ?? null,
        reviewedBy: source.rights.reviewedBy ?? null,
        reviewedAt: source.rights.reviewedAt ?? null,
        basis: source.rights.basis ?? null,
        nextAction: source.rights.nextAction ?? null
      } : null,
      linkedClaimCount: linkedClaims.length,
      linkedClaims,
      ...decision,
      priority: linkedClaims.length > 0 ? "high" : "normal"
    };
  }).sort((a, b) =>
    (a.priority === "high" ? 0 : 1) - (b.priority === "high" ? 0 : 1) ||
    b.linkedClaimCount - a.linkedClaimCount ||
    a.sourceId.localeCompare(b.sourceId)
  );

  const byReviewStatus = {};
  const byDecisionState = {};
  for (const item of sources) {
    byReviewStatus[item.reviewStatus] = (byReviewStatus[item.reviewStatus] ?? 0) + 1;
    byDecisionState[item.state] = (byDecisionState[item.state] ?? 0) + 1;
  }

  return {
    schemaVersion: "1.0.0",
    reportType: "source_rights_review_queue",
    generatedAt,
    counts: {
      sources: sources.length,
      linkedClaims: sources.reduce((sum, item) => sum + item.linkedClaimCount, 0),
      highPrioritySources: sources.filter(item => item.priority === "high").length,
      byReviewStatus,
      byDecisionState
    },
    policy: {
      readOnly: true,
      networkAccess: false,
      catalogMutation: false,
      rightsMutation: false,
      permissionInference: false,
      publicUrlDoesNotImplyPermission: true,
      processPermissionDoesNotImplyAutomatedAccess: true
    },
    sources
  };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
  };
  const database = JSON.parse(await readFile(resolve(option("--data", "data/robots.json")), "utf8"));
  const report = buildSourceRightsReviewQueue(database);
  const output = resolve(option("--output", "artifacts/phase1/source-rights-review-queue.json"));
  await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  process.stdout.write(JSON.stringify({
    status: "SOURCE_RIGHTS_REVIEW_QUEUE_READY",
    ...report.counts,
    output,
    readOnly: true,
    networkAccess: false,
    catalogMutation: false,
    rightsMutation: false
  }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    process.stderr.write("Source rights review queue failed: " + error.message + "\n");
    process.exitCode = 2;
  });
}
