import { createHash } from "node:crypto";

const SHA256 = /^[a-f0-9]{64}$/i;
const TRACKING_PARAMS = /^(utm_[a-z0-9_]+|fbclid|gclid|mc_cid|mc_eid)$/i;
const SENSITIVE_QUERY_PARAMS = /^(token|access[_-]?token|refresh[_-]?token|api[_-]?key|key|client[_-]?secret|secret|password|passwd|session|auth|authorization|code|signature|sig|credential|x-amz-(signature|credential|security-token)|x-goog-(signature|credential))$/i;

function hasSensitiveQuery(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value.trim());
    return [...url.searchParams.keys()].some(key => SENSITIVE_QUERY_PARAMS.test(key));
  } catch {
    return false;
  }
}

function stableJson(value) {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

function normalizeDoi(value) {
  if (typeof value !== "string") return null;
  const doi = value.trim().replace(/^https?:\/\/doi\.org\//i, "").replace(/^doi:\s*/i, "");
  if (!/^10\.\d{4,9}\/\S+$/i.test(doi) || /[\s<>]/.test(doi)) return null;
  return doi.toLowerCase();
}

export function normalizeCandidateUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password) return null;
    url.hash = "";
    url.hostname = url.hostname.toLowerCase();
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return url.toString();
  } catch {
    return null;
  }
}

function union(parent, left, right) {
  let a = left;
  let b = right;
  while (parent[a] !== a) a = parent[a];
  while (parent[b] !== b) b = parent[b];
  if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
}

function rootOf(parent, index) {
  let current = index;
  while (parent[current] !== current) current = parent[current];
  return current;
}

/**
 * Build a deterministic, read-only batch manifest and deduplication report.
 * Duplicate candidates are retained and linked to the first canonical candidate;
 * no source, evidence, catalog, rights, or publication records are mutated.
 */
export function buildAutonomousProductionBatch({
  candidates,
  expectedCount = 100,
  generatedAt = "1970-01-01T00:00:00.000Z"
} = {}) {
  if (!Array.isArray(candidates)) throw new TypeError("CANDIDATES_MUST_BE_ARRAY");
  if (!Number.isSafeInteger(expectedCount) || expectedCount < 1 || expectedCount > 1000) {
    throw new RangeError("EXPECTED_COUNT_OUT_OF_RANGE");
  }
  if (candidates.length !== expectedCount) {
    throw new Error("MANIFEST_COUNT_MISMATCH:" + candidates.length + ":EXPECTED:" + expectedCount);
  }
  if (!Number.isFinite(Date.parse(generatedAt))) throw new TypeError("INVALID_GENERATED_AT");

  const ids = new Set();
  const normalized = candidates.map((candidate, index) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new TypeError("INVALID_CANDIDATE_AT_INDEX:" + index);
    }
    const candidateId = candidate.id ?? candidate.proposalId;
    const id = typeof candidateId === "string" ? candidateId.trim() : "";
    if (!id) throw new Error("CANDIDATE_ID_REQUIRED_AT_INDEX:" + index);
    if (ids.has(id)) throw new Error("DUPLICATE_CANDIDATE_ID:" + id);
    ids.add(id);

    const provider = typeof candidate.discoveryProvider === "string"
      ? candidate.discoveryProvider.trim().toLowerCase() : "";
    const rawUrl = candidate.canonicalUrl ?? candidate.url ?? candidate.landingUrl;
    const sensitiveUrlQuery = hasSensitiveQuery(rawUrl);
    const url = sensitiveUrlQuery ? null : normalizeCandidateUrl(rawUrl);
    const doi = normalizeDoi(candidate.doi);
    const documentId = typeof candidate.documentId === "string" && candidate.documentId.trim()
      ? candidate.documentId.trim().toLowerCase() : null;
    const sha256 = typeof candidate.sha256 === "string" && SHA256.test(candidate.sha256)
      ? candidate.sha256.toLowerCase() : null;
    const issues = [];
    if (!provider) issues.push("DISCOVERY_PROVIDER_REQUIRED");
    if (sensitiveUrlQuery) issues.push("SENSITIVE_URL_QUERY_PARAMETER");
    if (!url && !doi && !documentId && !sha256) issues.push("NO_VALID_DEDUPLICATION_IDENTIFIER");
    if (candidate.sha256 && !sha256) issues.push("INVALID_SHA256");
    return { id, provider: provider || null, url, doi, documentId, sha256, issues, index };
  });

  const parent = normalized.map((_, index) => index);
  const keyOwners = new Map();
  const keysFor = item => [
    ["sha256", item.sha256],
    ["doi", item.doi],
    ["documentId", item.documentId],
    ["url", item.url]
  ];
  // Quarantined candidates must never become canonical owners or suppress valid records.
  for (const item of normalized.filter(candidate => candidate.issues.length === 0)) {
    for (const [kind, value] of keysFor(item)) {
      if (!value) continue;
      const key = kind + ":" + value;
      const owner = keyOwners.get(key);
      if (owner === undefined) {
        keyOwners.set(key, item.index);
      } else {
        union(parent, owner, item.index);
      }
    }
  }

  const groups = new Map();
  for (const item of normalized) {
    const root = item.issues.length ? item.index : rootOf(parent, item.index);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(item);
  }

  const records = normalized.map(item => {
    const groupRoot = item.issues.length ? item.index : rootOf(parent, item.index);
    const group = groups.get(groupRoot);
    const canonical = group[0];
    const matchedBy = item.index === canonical.index ? [] : keysFor(item)
      .filter(([kind, value]) => value && group.some(previous => previous.index !== item.index &&
        keysFor(previous).some(([previousKind, previousValue]) => previousKind === kind && previousValue === value)
      )).map(([kind]) => kind);
    const status = item.issues.length ? "quarantined" : item.index === canonical.index ? "unique" : "duplicate";
    return {
      id: item.id,
      discoveryProvider: item.provider,
      normalizedUrl: item.url,
      normalizedDoi: item.doi,
      documentId: item.documentId,
      sha256: item.sha256,
      status,
      canonicalCandidateId: status === "duplicate" ? canonical.id : item.id,
      duplicateOf: status === "duplicate" ? canonical.id : null,
      matchedBy,
      reasonCodes: item.issues
    };
  });

  const manifestRecords = normalized.map(({ id, provider, url, doi, documentId, sha256, issues }) =>
    ({ id, provider, url, doi, documentId, sha256, issues }));
  const manifestSha256 = createHash("sha256").update(stableJson(manifestRecords)).digest("hex");
  const summary = {
    expected: expectedCount,
    received: candidates.length,
    unique: records.filter(item => item.status === "unique").length,
    duplicates: records.filter(item => item.status === "duplicate").length,
    quarantined: records.filter(item => item.status === "quarantined").length,
    reconciled: records.length
  };

  return {
    schemaVersion: "1.0.0",
    runId: "pilot100-" + manifestSha256.slice(0, 20),
    generatedAt,
    mode: "dry_run",
    manifest: { expectedCount, candidateCount: candidates.length, sha256: manifestSha256, records: records.map(item => item.id) },
    summary,
    candidates: records,
    policy: {
      sourceRegistryMutationAllowed: false,
      evidenceRegistryMutationAllowed: false,
      catalogMutationAllowed: false,
      downloadAllowed: false,
      publicationAllowed: false,
      duplicateRecordsDeleted: false,
      duplicateRecordsRetainedAndLinked: true
    }
  };
}
