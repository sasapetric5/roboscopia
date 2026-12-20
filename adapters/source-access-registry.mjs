// Read-only resolver for explicitly reviewed automated-access grants.
// It never infers permission from robots.txt, a public URL, an open licence label,
// or a document's existence in the evidence registry.

function normalizedHttpsUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    url.hash = "";
    return url.toString();
  } catch { return null; }
}

function validDate(value) {
  if (typeof value !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function deny(code) {
  return { allowed: false, code, source: null };
}

/**
 * Resolve one exact document-registry record against an explicit source-access grant.
 * Inputs are injected so the same resolver can be tested offline and used by a Worker.
 */
export function resolveWorkerSourceAuthorization({
  url, evidenceRegistry, accessRegistry,
} = {}) {
  const requestedUrl = normalizedHttpsUrl(url);
  if (!requestedUrl) return deny("SOURCE_URL_INVALID");
  if (!evidenceRegistry || !Array.isArray(evidenceRegistry.sources) ||
      !accessRegistry || !Array.isArray(accessRegistry.grants)) {
    return deny("SOURCE_REGISTRY_UNAVAILABLE");
  }
  if (accessRegistry.policy?.networkAutomation !== true ||
      accessRegistry.policy?.scraping !== true) {
    return deny("GLOBAL_AUTOMATED_ACCESS_POLICY_DISABLED");
  }

  const matches = evidenceRegistry.sources.filter(record =>
    normalizedHttpsUrl(record?.sourcePageUrl) === requestedUrl
  );
  if (matches.length === 0) return deny("SOURCE_NOT_REGISTERED");
  if (matches.length !== 1) return deny("SOURCE_REGISTRY_MATCH_AMBIGUOUS");

  const record = matches[0];
  if (typeof record.id !== "string" || !record.id ||
      typeof record.canonicalSourceId !== "string" || !/^src-\\d{4,}$/.test(record.canonicalSourceId) ||
      typeof record.officialHost !== "string" || !record.officialHost) {
    return deny("CANONICAL_SOURCE_RECORD_INVALID");
  }

  const grants = accessRegistry.grants.filter(grant =>
    grant?.documentRegistryId === record.id &&
    grant?.sourceId === record.canonicalSourceId &&
    normalizedHttpsUrl(grant?.sourcePageUrl) === requestedUrl &&
    typeof grant?.officialHost === "string" &&
    grant.officialHost.toLowerCase() === record.officialHost.toLowerCase()
  );
  if (grants.length === 0) return deny("SOURCE_ACCESS_GRANT_MISSING");
  if (grants.length !== 1) return deny("SOURCE_ACCESS_GRANT_AMBIGUOUS");

  const grant = grants[0];
  if (grant.reviewStatus !== "verified" ||
      !["manufacturer_primary", "independent_primary"].includes(grant.authorityTier) ||
      grant.automatedAccessPermitted !== true ||
      typeof grant.rights?.reviewedBy !== "string" || !grant.rights.reviewedBy.trim() ||
      !validDate(grant.rights.reviewedAt) ||
      typeof grant.rights.basis !== "string" || !grant.rights.basis.trim()) {
    return deny("SOURCE_ACCESS_GRANT_INVALID");
  }

  return {
    allowed: true,
    code: "SOURCE_ACCESS_AUTHORIZED",
    source: {
      id: record.canonicalSourceId,
      documentRegistryId: record.id,
      sourcePageUrl: requestedUrl,
      officialHost: record.officialHost.toLowerCase(),
      authorityTier: grant.authorityTier,
      reviewStatus: grant.reviewStatus,
      automatedAccessPermitted: true,
      rights: {
        reviewedBy: grant.rights.reviewedBy,
        reviewedAt: grant.rights.reviewedAt,
        basis: grant.rights.basis,
      },
    },
  };
}
