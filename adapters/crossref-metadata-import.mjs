const MAX_RECORDS = 500;
const DOI_PREFIX = /^https?:\/\/doi\.org\//i;

function cleanText(value, max = 1000) {
  if (typeof value !== "string") return null;
  const text = value.replace(/\u0000/g, "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

function normalizeDoi(value) {
  if (typeof value !== "string") return null;
  const doi = value.trim().replace(DOI_PREFIX, "").replace(/^doi:\s*/i, "");
  if (!/^10\.\d{4,9}\/\S+$/i.test(doi) || /[\s<>]/.test(doi)) return null;
  return doi;
}

function httpsUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function publicationDate(item) {
  for (const key of ["published-print", "published-online", "issued", "created"]) {
    const parts = item?.[key]?.["date-parts"]?.[0];
    if (!Array.isArray(parts) || !parts.length || !parts.every(Number.isInteger)) continue;
    const [year, month, day] = parts;
    if (year < 1400 || year > 2200) continue;
    if (month !== undefined && (month < 1 || month > 12)) continue;
    if (day !== undefined && (day < 1 || day > 31)) continue;
    return [year, month, day].filter(value => value !== undefined)
      .map((value, index) => index === 0 ? String(value).padStart(4, "0") : String(value).padStart(2, "0"))
      .join("-");
  }
  return null;
}

function normalizeAuthors(authors) {
  if (!Array.isArray(authors)) return [];
  return authors.slice(0, 20).map(author => ({
    given: cleanText(author?.given, 120),
    family: cleanText(author?.family, 120),
    orcid: typeof author?.ORCID === "string" ? httpsUrl(author.ORCID) : null
  })).filter(author => author.given || author.family || author.orcid);
}

/**
 * Converts a locally acquired Crossref /works JSON response into discovery proposals.
 * This function performs no network access, document download, rights inference,
 * source-registry mutation, evidence approval, or catalog publication.
 */
export function importCrossrefMetadata(payload, { maxRecords = 100 } = {}) {
  if (!Number.isSafeInteger(maxRecords) || maxRecords < 1 || maxRecords > MAX_RECORDS) {
    throw new TypeError("INVALID_CROSSREF_IMPORT_LIMIT");
  }
  const items = payload?.message?.items;
  if (!Array.isArray(items)) throw new TypeError("INVALID_CROSSREF_RESPONSE_ENVELOPE");
  const selected = items.slice(0, maxRecords);
  const proposals = [];
  const rejected = [];
  const seen = new Map();

  for (let index = 0; index < selected.length; index++) {
    const item = selected[index];
    const doi = normalizeDoi(item?.DOI);
    const title = cleanText(Array.isArray(item?.title) ? item.title[0] : item?.title, 500);
    if (!doi || !title) {
      rejected.push({ index, reason: !doi ? "MISSING_OR_INVALID_DOI" : "MISSING_TITLE" });
      continue;
    }
    const key = doi.toLowerCase();
    if (seen.has(key)) {
      rejected.push({ index, reason: "DUPLICATE_DOI", duplicateOf: seen.get(key) });
      continue;
    }
    seen.set(key, proposals.length);

    const licenseReferences = Array.isArray(item.license)
      ? item.license.slice(0, 10).map(entry => httpsUrl(entry?.URL)).filter(Boolean)
      : [];
    const landingUrl = httpsUrl(item.URL) ?? "https://doi.org/" + doi;
    const containerTitle = cleanText(Array.isArray(item["container-title"])
      ? item["container-title"][0] : item["container-title"], 300);

    proposals.push({
      proposalId: "crossref:" + key,
      discoveryProvider: "crossref",
      recordType: "scholarly_publication_candidate",
      doi,
      title,
      publisher: cleanText(item.publisher, 300),
      containerTitle,
      workType: cleanText(item.type, 100),
      publicationDate: publicationDate(item),
      authors: normalizeAuthors(item.author),
      landingUrl,
      crossrefRecordUrl: "https://api.crossref.org/works/" + encodeURIComponent(doi),
      licenseReferences,
      licenseEvidenceStatus: licenseReferences.length ? "metadata_reference_only" : "not_present",
      abstractRetained: false,
      rights: {
        status: "unknown",
        processingPermitted: false,
        redistributionPermitted: false,
        publicationPermitted: false
      },
      reviewStatus: "pending",
      evidenceStatus: "not_extracted",
      publication: { status: "blocked", catalogMutationAllowed: false }
    });
  }

  return {
    schemaVersion: "1.0.0",
    importer: "roboscopia-crossref-metadata-import",
    mode: "offline_metadata_import",
    inputCount: items.length,
    processedCount: selected.length,
    proposals,
    rejected,
    policy: {
      networkAccessPerformed: false,
      documentDownloaded: false,
      abstractRetained: false,
      licenseMetadataIsPermissionProof: false,
      sourceRegistryMutationAllowed: false,
      evidenceApprovalAllowed: false,
      catalogMutationAllowed: false,
      publicationAllowed: false
    },
    counts: {
      proposals: proposals.length,
      rejected: rejected.length,
      duplicateDoi: rejected.filter(item => item.reason === "DUPLICATE_DOI").length
    }
  };
}
