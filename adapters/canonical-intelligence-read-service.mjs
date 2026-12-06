/**
 * Read-only Intelligence data adapter over Roboscopia canonical catalogs.
 * Replaces ZIP-era filesystem assumptions with explicit in-memory canonical inputs.
 * No directory scanning, fallback catalog, network access, or writes.
 */
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (code, details = {}) => ({ ok: false, code, ...details,
  policy: { externalNetwork: false, catalogMutation: false, automaticApproval: false, publication: false } });

function validateCatalog(database, domain) {
  if (!plain(database) || !Array.isArray(database.records))
    return { error: domain === "robot" ? "ROBOT_CATALOG_UNAVAILABLE" : "CNC_CATALOG_UNAVAILABLE" };
  if (database.records.length === 0)
    return { error: domain === "robot" ? "ROBOT_CATALOG_EMPTY" : "CNC_CATALOG_EMPTY" };
  const ids = new Set();
  for (const record of database.records) {
    if (!plain(record) || typeof record.id !== "string" || !record.id.trim())
      return { error: domain === "robot" ? "INVALID_ROBOT_RECORD_ID" : "INVALID_CNC_RECORD_ID" };
    if (ids.has(record.id))
      return { error: domain === "robot" ? "DUPLICATE_ROBOT_MODEL_ID" : "DUPLICATE_CNC_MODEL_ID", modelId: record.id };
    ids.add(record.id);
  }
  return { ids };
}

function normalizeClaims(record, domain) {
  if (!Array.isArray(record.specifications))
    return { error: "MODEL_SPECIFICATIONS_UNAVAILABLE" };
  const claims = [];
  const keys = new Set();
  for (const spec of record.specifications) {
    if (!plain(spec) || typeof spec.name !== "string" || !spec.name.trim())
      return { error: "INVALID_SPECIFICATION_RECORD" };
    const key = spec.name.trim().toLocaleLowerCase("en");
    if (keys.has(key)) return { error: "DUPLICATE_SPECIFICATION_CLAIM", specification: spec.name };
    keys.add(key);
    const provenance = plain(spec.provenance) ? spec.provenance : {};
    claims.push({
      modelId: record.id,
      specification: spec.name,
      specificationId: key,
      value: spec.value ?? null,
      unit: typeof spec.unit === "string" ? spec.unit : "",
      qualifier: spec.qualifier ?? null,
      sourceId: spec.sourceId ?? provenance.sourceId ?? null,
      verificationStatus: provenance.verificationStatus ?? "source_linked_unverified",
      humanReview: null,
      domain
    });
  }
  return { claims };
}

/**
 * Both canonical domains are required by default. The returned callbacks fit
 * createComparisonCompatibilityAgent({ getModel, getClaims }).
 */
export function createCanonicalIntelligenceReadService({ robotDatabase, cncDatabase } = {}) {
  const robot = validateCatalog(robotDatabase, "robot");
  if (robot.error) return fail(robot.error);
  const cnc = validateCatalog(cncDatabase, "cnc");
  if (cnc.error) return fail(cnc.error);

  const models = new Map();
  for (const [domain, database] of [["robot", robotDatabase], ["cnc", cncDatabase]]) {
    for (const record of database.records) {
      if (models.has(record.id)) return fail("CROSS_DOMAIN_MODEL_ID_COLLISION", { modelId: record.id });
      models.set(record.id, { domain, record });
    }
  }

  const service = {
    ok: true,
    getModel(modelId) {
      const entry = models.get(modelId);
      if (!entry) return null;
      return { id: entry.record.id, name: entry.record.model ?? entry.record.name ?? entry.record.id, domain: entry.domain };
    },
    getClaims(modelId) {
      const entry = models.get(modelId);
      if (!entry) return null;
      const normalized = normalizeClaims(entry.record, entry.domain);
      return normalized.error ? null : normalized.claims;
    },
    inspectModel(modelId) {
      const entry = models.get(modelId);
      if (!entry) return fail("MODEL_NOT_REGISTERED", { modelId });
      const normalized = normalizeClaims(entry.record, entry.domain);
      if (normalized.error) return fail(normalized.error, { modelId, specification: normalized.specification });
      return { ok: true, model: { id: entry.record.id, name: entry.record.model ?? entry.record.name ?? entry.record.id, domain: entry.domain },
        claims: normalized.claims, policy: { externalNetwork: false, catalogMutation: false, automaticApproval: false, publication: false } };
    },
    summary: Object.freeze({ robotModels: robotDatabase.records.length, cncModels: cncDatabase.records.length, totalModels: models.size,
      sourceRegistryEntries: Array.isArray(robotDatabase.sources) ? robotDatabase.sources.length : 0 })
  };
  return Object.freeze(service);
}
