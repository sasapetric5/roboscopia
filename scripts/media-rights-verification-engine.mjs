import { createHash } from "node:crypto";

const OPENVERSE_API = "https://api.openverse.org/v1/images/";
const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
const LICENSES = new Map([
  ["cc0-1.0", { id: "CC0-1.0", version: "1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/", commercial: true, derivatives: true }],
  ["by", { id: "CC-BY-4.0", version: "4.0", url: "https://creativecommons.org/licenses/by/4.0/", commercial: true, derivatives: true }],
  ["by-4.0", { id: "CC-BY-4.0", version: "4.0", url: "https://creativecommons.org/licenses/by/4.0/", commercial: true, derivatives: true }],
  ["cc by 4.0", { id: "CC-BY-4.0", version: "4.0", url: "https://creativecommons.org/licenses/by/4.0/", commercial: true, derivatives: true }],
  ["by-sa", { id: "CC-BY-SA-4.0", version: "4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/", commercial: true, derivatives: true, shareAlike: true }],
  ["by-sa-4.0", { id: "CC-BY-SA-4.0", version: "4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/", commercial: true, derivatives: true, shareAlike: true }],
  ["cc by-sa 4.0", { id: "CC-BY-SA-4.0", version: "4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/", commercial: true, derivatives: true, shareAlike: true }],
  ["cc0 1.0", { id: "CC0-1.0", version: "1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/", commercial: true, derivatives: true }],
  ["cc0", { id: "CC0-1.0", version: "1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/", commercial: true, derivatives: true }],
  ["public domain", { id: "CC0-1.0", version: "1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/", commercial: true, derivatives: true }]
]);

const clean = value => typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : "";
const normalized = value => clean(value).toLowerCase();
const https = value => {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; }
  catch { return false; }
};
const sha256 = value => createHash("sha256").update(value, "utf8").digest("hex");

function blocked(code, message, candidateId = null) {
  return {
    schemaVersion: "1.0.0",
    status: "QUARANTINED",
    candidateId,
    reasonCodes: [code],
    message,
    rightsStatus: "review_required",
    publicationEligible: false,
    catalogMutationAllowed: false
  };
}

function resolveLicense(name, version, url) {
  const item = LICENSES.get(normalized(name));
  if (!item || normalized(version) !== item.version || url !== item.url) return null;
  return item;
}

function readOpenverse(payload) {
  const item = payload?.result && typeof payload.result === "object" ? payload.result : payload;
  return {
    provider: "openverse",
    id: clean(item?.id),
    title: clean(item?.title),
    creator: clean(item?.creator),
    sourceAssetUrl: clean(item?.foreign_landing_url),
    mediaUrl: clean(item?.url),
    license: clean(item?.license),
    licenseVersion: clean(item?.license_version),
    licenseUrl: clean(item?.license_url),
    attribution: clean(item?.attribution),
    metadataUpdatedAt: clean(item?.updated_on || item?.created_on)
  };
}

function readCommons(payload) {
  const pages = payload?.query?.pages;
  const page = Array.isArray(pages) ? pages[0] : null;
  const info = Array.isArray(page?.imageinfo) ? page.imageinfo[0] : null;
  const meta = info?.extmetadata ?? {};
  const value = key => clean(meta[key]?.value);
  return {
    provider: "wikimedia_commons",
    id: page?.pageid == null ? "" : String(page.pageid),
    title: clean(page?.title).replace(/^File:/i, ""),
    creator: value("Artist"),
    sourceAssetUrl: clean(page?.canonicalurl),
    mediaUrl: clean(info?.url),
    license: value("LicenseShortName"),
    licenseVersion: value("LicenseVersion"),
    licenseUrl: value("LicenseUrl"),
    attribution: value("Attribution") || value("Credit"),
    usageTerms: value("UsageTerms"),
    restrictions: value("Restrictions"),
    copyrighted: value("Copyrighted"),
    permission: value("Permission"),
    metadataUpdatedAt: value("DateTime")
  };
}

async function requestJson(fetchImpl, url, provider) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      redirect: "error"
    });
  } catch {
    throw new Error(provider.toUpperCase() + "_METADATA_REQUEST_FAILED");
  }
  if (!response?.ok) throw new Error(provider + "_METADATA_HTTP_" + (response?.status ?? "UNKNOWN"));
  try { return await response.json(); }
  catch { throw new Error(provider + "_METADATA_INVALID_JSON"); }
}

function metadataUrl(candidate) {
  if (candidate.provider === "openverse") {
    if (typeof candidate.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(candidate.id.replace(/^openverse:/, ""))) return null;
    return OPENVERSE_API + encodeURIComponent(candidate.id.replace(/^openverse:/, "")) + "/";
  }
  if (candidate.provider === "wikimedia_commons") {
    let source;
    try { source = new URL(candidate.sourceAssetUrl); } catch { return null; }
    if (source.protocol !== "https:" || source.hostname !== "commons.wikimedia.org" || !source.pathname.startsWith("/wiki/File:")) return null;
    let title;
    try { title = decodeURIComponent(source.pathname.slice("/wiki/".length)); }
    catch { return null; }
    const url = new URL(COMMONS_API);
    url.search = new URLSearchParams({
      action: "query", titles: title, prop: "imageinfo",
      iiprop: "url|extmetadata", format: "json", formatversion: "2"
    }).toString();
    return url.toString();
  }
  return null;
}

/**
 * Re-fetches provider metadata from its fixed first-party API. It never fetches
 * the media binary, follows arbitrary URLs, or changes catalog/publication data.
 * A successful result validates metadata consistency, not the uploader's legal
 * authority or every third-party right in the depicted scene.
 */
export async function verifyMediaRightsCandidate({
  candidate,
  fetchImpl = globalThis.fetch,
  now = new Date().toISOString()
} = {}) {
  const candidateId = candidate?.id ?? null;
  if (!candidate || typeof candidate !== "object") return blocked("CANDIDATE_MISSING", "A discovered media candidate is required.");
  if (!https(candidate.sourceAssetUrl)) return blocked("ORIGINAL_ASSET_PAGE_INVALID", "The original asset page must be an HTTPS URL.", candidateId);
  if (typeof fetchImpl !== "function") return blocked("FETCH_IMPLEMENTATION_MISSING", "A metadata fetch implementation is required.", candidateId);
  if (!Number.isFinite(Date.parse(now))) return blocked("INVALID_VERIFICATION_TIMESTAMP", "A valid verification timestamp is required.", candidateId);

  const endpoint = metadataUrl(candidate);
  if (!endpoint) return blocked("UNSUPPORTED_OR_UNSAFE_PROVIDER_REFERENCE", "The provider reference is not a supported first-party metadata endpoint.", candidateId);

  let payload;
  try { payload = await requestJson(fetchImpl, endpoint, candidate.provider); }
  catch (error) {
    return blocked(String(error.message || "METADATA_REQUEST_FAILED"), "Fresh provider metadata could not be retrieved; no rights conclusion is made.", candidateId);
  }

  const fresh = candidate.provider === "openverse" ? readOpenverse(payload) : readCommons(payload);
  const expectedId = String(candidate.id).replace(/^(openverse|wikimedia):/, "");
  if (!fresh.id || fresh.id !== expectedId) return blocked("PROVIDER_ASSET_ID_MISMATCH", "The provider response does not identify the exact discovered asset.", candidateId);
  if (!fresh.sourceAssetUrl || fresh.sourceAssetUrl !== candidate.sourceAssetUrl) return blocked("ORIGINAL_ASSET_PAGE_MISMATCH", "The refreshed provider record points to a different or missing original asset page.", candidateId);
  if (!fresh.title || !fresh.creator || !fresh.mediaUrl || !https(fresh.mediaUrl)) {
    return blocked("CORE_ATTRIBUTION_METADATA_INCOMPLETE", "Title, creator and HTTPS media locator are required for a usable attribution record.", candidateId);
  }
  if (candidate.title && normalized(candidate.title) !== normalized(fresh.title)) return blocked("TITLE_METADATA_CHANGED", "The title changed since discovery; refresh and reconcile the candidate.", candidateId);
  if (candidate.creator && normalized(candidate.creator) !== normalized(fresh.creator)) return blocked("CREATOR_METADATA_CHANGED", "The creator changed since discovery; attribution must be reviewed again.", candidateId);

  const license = resolveLicense(fresh.license, fresh.licenseVersion, fresh.licenseUrl);
  if (!license) return blocked("LICENSE_METADATA_NOT_CANONICAL", "The current provider metadata does not confirm an allowlisted exact licence, version and canonical URL.", candidateId);
  if (candidate.licenseUrl && candidate.licenseUrl !== fresh.licenseUrl) return blocked("LICENSE_CHANGED_SINCE_DISCOVERY", "The licence URL changed since discovery.", candidateId);
  if (candidate.licenseVersion && normalized(candidate.licenseVersion) !== normalized(fresh.licenseVersion)) return blocked("LICENSE_VERSION_CHANGED", "The licence version changed since discovery.", candidateId);
  if (fresh.provider === "wikimedia_commons" &&
      (normalized(fresh.copyrighted) === "true" || normalized(fresh.restrictions).length > 0)) {
    return blocked("THIRD_PARTY_OR_RESTRICTION_FLAG_PRESENT", "The Commons record contains a copyright or restriction flag requiring exception review.", candidateId);
  }
  if (!fresh.attribution && license.id !== "CC0-1.0") {
    return blocked("ATTRIBUTION_METADATA_MISSING", "The provider did not supply attribution metadata required for this licence.", candidateId);
  }

  const attribution = {
    title: fresh.title,
    creator: fresh.creator,
    sourceUrl: fresh.sourceAssetUrl,
    licenseId: license.id,
    licenseVersion: license.version,
    licenseUrl: license.url,
    attributionText: fresh.attribution || null,
    modificationNotice: "No modification recorded; update this field if the media is cropped, resized, annotated or otherwise adapted."
  };
  const metadataEvidence = {
    provider: fresh.provider,
    providerAssetId: fresh.id,
    title: fresh.title,
    creator: fresh.creator,
    sourceAssetUrl: fresh.sourceAssetUrl,
    mediaUrl: fresh.mediaUrl,
    licenseId: license.id,
    licenseVersion: license.version,
    licenseUrl: license.url,
    attributionText: fresh.attribution || null,
    providerMetadataUpdatedAt: fresh.metadataUpdatedAt || null,
    checkedAt: now,
    metadataSha256: sha256(JSON.stringify(fresh))
  };

  return {
    schemaVersion: "1.0.0",
    status: "METADATA_VERIFIED",
    candidateId,
    licenseCategory: license.id === "CC0-1.0" ? 1 : 2,
    reasonCodes: [],
    message: "Fresh first-party provider metadata matches the exact asset and canonical open licence. This is not proof of uploader authority or complete third-party rights clearance.",
    rightsStatus: "authority_and_third_party_rights_pending",
    metadataEvidence,
    attribution,
    requiredNextChecks: [
      "rightsholder_authority_or_valid_public_domain_basis",
      "depicted_people_trademarks_logos_and_third_party_content",
      "intended_operation_scope_and_commercial_context",
      "hosting_cropping_thumbnail_and_deepzoom_permissions",
      ...(license.shareAlike ? ["share_alike_downstream_license_compatibility"] : [])
    ],
    automatedMetadataVerificationPassed: true,
    publicationEligible: false,
    catalogMutationAllowed: false
  };
}

export const MEDIA_RIGHTS_VERIFICATION_VERSION = "1.0.0";
