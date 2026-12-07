/**
 * Conservative, provider-neutral triage for open media licences.
 *
 * This classifies discovery metadata only. It never grants rights or approves
 * publication: the original asset page, exact licence text/version, intended
 * operations, attribution and third-party rights still require verification.
 */
const LICENSES = [
  { id: "CC0-1.0", aliases: ["cc0", "cc0 1.0", "cc0-1.0", "public domain"], urls: ["https://creativecommons.org/publicdomain/zero/1.0/"], category: 1, label: "CC0 / public-domain dedication" },
  { id: "CC-BY-4.0", aliases: ["by", "cc by 4.0", "cc-by-4.0"], urls: ["https://creativecommons.org/licenses/by/4.0/"], category: 2, label: "CC BY 4.0" },
  { id: "CC-BY-SA-4.0", aliases: ["by-sa", "cc by-sa 4.0", "cc-by-sa-4.0"], urls: ["https://creativecommons.org/licenses/by-sa/4.0/"], category: 2, label: "CC BY-SA 4.0" }
];

function normalized(value) {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/\s+/g, " ") : "";
}
function https(value) {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; }
  catch { return false; }
}

export function assessOpenMediaLicense(candidate = {}) {
  const id = normalized(candidate.license);
  const version = normalized(candidate.licenseVersion);
  const license = LICENSES.find(item => item.aliases.includes(id) ||
    (item.id === "CC0-1.0" && id === "cc0") ||
    (item.id === "CC-BY-4.0" && id === "by") ||
    (item.id === "CC-BY-SA-4.0" && id === "by-sa"));
  if (!license) return {
    classification: "not_eligible",
    category: null,
    licenseId: null,
    reasonCode: "LICENSE_NOT_IN_AUTOMATION_ALLOWLIST",
    automatedVerificationEligible: false,
    publicationEligible: false
  };
  const expectedVersion = license.id.endsWith("4.0") ? "4.0" : "1.0";
  if (version !== expectedVersion) return {
    classification: "not_eligible", category: license.category, licenseId: license.id,
    reasonCode: "LICENSE_VERSION_MISMATCH", automatedVerificationEligible: false, publicationEligible: false
  };
  if (!https(candidate.licenseUrl) || !license.urls.includes(candidate.licenseUrl)) return {
    classification: "not_eligible", category: license.category, licenseId: license.id,
    reasonCode: "CANONICAL_LICENSE_URL_NOT_CONFIRMED", automatedVerificationEligible: false, publicationEligible: false
  };
  if (!https(candidate.sourceAssetUrl)) return {
    classification: "not_eligible", category: license.category, licenseId: license.id,
    reasonCode: "ORIGINAL_ASSET_PAGE_MISSING", automatedVerificationEligible: false, publicationEligible: false
  };
  return {
    classification: "open_license_candidate",
    category: license.category,
    licenseId: license.id,
    label: license.label,
    reasonCode: "ORIGINAL_ASSET_AND_SCOPE_VERIFICATION_REQUIRED",
    creatorAttributionAvailable: Boolean(typeof candidate.creator === "string" && candidate.creator.trim()),
    automatedVerificationEligible: true,
    requiredChecks: [
      "original_asset_page_and_exact_license_verified",
      "rightsholder_authority_and_third_party_rights_checked",
      "commercial_public_display_scope_confirmed",
      "hosting_and_required_transformations_permitted",
      "attribution_payload_complete",
      ...(license.id === "CC-BY-SA-4.0" ? ["share_alike_downstream_license_compatibility_confirmed"] : [])
    ],
    publicationEligible: false
  };
}
