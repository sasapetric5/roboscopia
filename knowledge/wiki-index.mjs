/**
 * Repository-native Roboscopia Knowledge Wiki index.
 * Pure deterministic validation/indexing; no file, network, rights, catalog or publication authority.
 */
const KINDS = new Set(["source", "document", "claim", "decision", "model", "note"]);
const CLAIM_STATES = new Set(["unknown", "unverified", "verified", "conflicted", "not_applicable"]);
const RIGHTS_STATES = new Set(["unknown", "allowed", "denied"]);
const ID = /^[a-z0-9][a-z0-9._:-]{1,127}$/;
const SHA256 = /^[a-f0-9]{64}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const uniqueIds = value => Array.isArray(value) && value.length <= 500 &&
  value.every(item => typeof item === "string" && ID.test(item)) && new Set(value).size === value.length;
const validDate = value => value === null || (typeof value === "string" && ISO_DATE.test(value) && !Number.isNaN(Date.parse(value)));

export function validateWikiRecord(record) {
  const errors = [];
  if (!plain(record)) return { ok: false, errors: ["RECORD_MUST_BE_OBJECT"] };
  if (typeof record.id !== "string" || !ID.test(record.id)) errors.push("INVALID_ID");
  if (typeof record.title !== "string" || !record.title.trim() || record.title.length > 240) errors.push("INVALID_TITLE");
  if (!KINDS.has(record.kind)) errors.push("INVALID_KIND");
  for (const field of ["entityRefs", "sourceRefs", "evidenceRefs", "links"]) {
    if (!uniqueIds(record[field] ?? [])) errors.push("INVALID_" + field.toUpperCase());
  }
  if (!CLAIM_STATES.has(record.claimStatus)) errors.push("INVALID_CLAIM_STATUS");
  if (record.claimStatus === "verified" && (!(record.sourceRefs?.length) || !(record.evidenceRefs?.length))) {
    errors.push("VERIFIED_CLAIM_REQUIRES_SOURCE_AND_EVIDENCE_REFS");
  }
  if (!plain(record.rights)) errors.push("RIGHTS_OBJECT_REQUIRED");
  else {
    for (const scope of ["process", "download", "publicDisplay"]) {
      if (!RIGHTS_STATES.has(record.rights[scope])) errors.push("INVALID_RIGHTS_" + scope.toUpperCase());
    }
    if (record.rights.publicDisplay === "allowed" &&
        (!uniqueIds(record.rights.evidenceRefs ?? []) || !record.rights.evidenceRefs?.length)) {
      errors.push("PUBLIC_DISPLAY_REQUIRES_RIGHTS_EVIDENCE_REFS");
    }
  }
  if (record.document !== null && record.document !== undefined) {
    if (!plain(record.document) || typeof record.document.version !== "string" ||
        !record.document.version.trim() || typeof record.document.sha256 !== "string" ||
        !SHA256.test(record.document.sha256) || !validDate(record.document.capturedAt ?? null) ||
        !validDate(record.document.acquiredAt ?? null)) errors.push("INVALID_DOCUMENT_PROVENANCE");
  }
  if (!validDate(record.createdAt) || !validDate(record.updatedAt) ||
      (record.lastVerifiedAt !== undefined && !validDate(record.lastVerifiedAt))) errors.push("INVALID_RECORD_DATES");
  if (typeof record.body !== "string" || record.body.length > 200000) errors.push("INVALID_BODY");
  return { ok: errors.length === 0, errors };
}

/** Extract [[stable-id]] and [[stable-id|display label]] links. */
export function extractWikiLinks(markdown) {
  if (typeof markdown !== "string") return [];
  const found = [];
  const pattern = /\[\[([a-z0-9][a-z0-9._:-]{1,127})(?:\|[^\]\n]{1,160})?\]\]/g;
  for (const match of markdown.matchAll(pattern)) if (!found.includes(match[1])) found.push(match[1]);
  return found;
}

/** Builds a read-only index. Unknown links and stale/unknown dates are surfaced, never repaired. */
export function buildKnowledgeIndex(records, { asOf, freshnessDays = 365 } = {}) {
  if (!Array.isArray(records) || records.length > 10000 || typeof asOf !== "string" ||
      !validDate(asOf) || !Number.isInteger(freshnessDays) || freshnessDays < 1 || freshnessDays > 36500) {
    return { ok: false, code: "INVALID_INDEX_INPUT", entries: [], errors: [] };
  }
  const errors = [];
  const byId = new Map();
  for (const record of records) {
    const validation = validateWikiRecord(record);
    if (!validation.ok) errors.push({ id: record?.id ?? null, errors: validation.errors });
    else if (byId.has(record.id)) errors.push({ id: record.id, errors: ["DUPLICATE_ID"] });
    else byId.set(record.id, record);
  }
  if (errors.length) return { ok: false, code: "INVALID_WIKI_RECORDS", entries: [], errors };

  const backlinks = new Map([...byId.keys()].map(id => [id, []]));
  const entries = [];
  const cutoff = Date.parse(asOf) - freshnessDays * 86400000;
  for (const record of [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const links = [...new Set([...(record.links ?? []), ...extractWikiLinks(record.body)])].sort();
    const unresolvedLinks = links.filter(id => !byId.has(id));
    for (const target of links) if (backlinks.has(target)) backlinks.get(target).push(record.id);
    let freshness = "not_applicable";
    if (record.lastVerifiedAt !== undefined || ["source", "document", "claim"].includes(record.kind)) {
      freshness = !record.lastVerifiedAt ? "verification_date_unknown" :
        Date.parse(record.lastVerifiedAt) < cutoff ? "stale" : "current";
    }
    entries.push({
      id: record.id, title: record.title, kind: record.kind,
      entityRefs: [...(record.entityRefs ?? [])], sourceRefs: [...(record.sourceRefs ?? [])],
      claimStatus: record.claimStatus, rights: { ...record.rights }, links, unresolvedLinks,
      backlinks: [], freshness, publicationEligible: false,
    });
  }
  for (const entry of entries) entry.backlinks = backlinks.get(entry.id).sort();
  return {
    ok: true, code: "KNOWLEDGE_INDEX_READY", entries,
    summary: {
      records: entries.length,
      unresolvedLinks: entries.reduce((n, entry) => n + entry.unresolvedLinks.length, 0),
      stale: entries.filter(entry => entry.freshness === "stale").length,
      verificationDateUnknown: entries.filter(entry => entry.freshness === "verification_date_unknown").length,
    },
    policy: { readsOnly: true, factualApproval: false, rightsDecision: false, catalogMutation: false, publication: false },
  };
}
