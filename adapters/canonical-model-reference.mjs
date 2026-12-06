/**
 * Read-only resolver for cross-module canonical model references.
 * The canonical catalogs remain the only owners of model identity.
 */

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

function blocked(code, message) {
  return { status: "blocked", code, message, model: null, readOnly: true };
}

/**
 * Resolve { domain: "robot" | "cnc", modelId } against the canonical catalog.
 * This helper does not infer aliases, sample/demo fallbacks, or publication status.
 */
export function resolveCanonicalModelReference({ robotDatabase, cncDatabase, modelRef } = {}) {
  if (!isRecord(modelRef)) {
    return blocked("INVALID_MODEL_REFERENCE", "modelRef must be an object.");
  }

  const { domain, modelId } = modelRef;
  if (!["robot", "cnc"].includes(domain) || typeof modelId !== "string" || !modelId.trim()) {
    return blocked("INVALID_MODEL_REFERENCE", 'modelRef must contain domain "robot" or "cnc" and a non-empty modelId.');
  }

  const database = domain === "robot" ? robotDatabase : cncDatabase;
  const canonicalPath = domain === "robot" ? "data/robots.json" : "data/cnc.json";

  if (!isRecord(database) || !Array.isArray(database.records)) {
    return blocked("CANONICAL_DOMAIN_UNAVAILABLE", `Canonical ${domain} catalog is missing or has no records array.`);
  }

  const matches = database.records.filter(record => isRecord(record) && record.id === modelId);
  if (matches.length === 0) {
    return blocked("UNKNOWN_CANONICAL_MODEL", `No canonical ${domain} model matches ID "${modelId}".`);
  }
  if (matches.length > 1) {
    return blocked("DUPLICATE_CANONICAL_MODEL_ID", `Canonical ${domain} catalog contains duplicate model ID "${modelId}".`);
  }

  return {
    status: "resolved",
    domain,
    modelId,
    canonicalPath,
    model: matches[0],
    readOnly: true
  };
}
