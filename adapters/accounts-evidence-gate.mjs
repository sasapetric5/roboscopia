import { createHash } from "node:crypto";

const AUTHORITIES = new Set(["manufacturer_primary", "independent_primary"]);
const PARSERS = new Set(["opendataloader-pdf", "docling", "paddleocr", "poppler", "manual-html"]);
const SHA256 = /^[a-f0-9]{64}$/i;

const comparable = (value) => {
  if (typeof value === "number" && Number.isFinite(value)) return `n:${value}`;
  if (typeof value === "string" && value.trim()) {
    return `s:${value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()}`;
  }
  return null;
};

function canonicalHttps(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password || (url.port && url.port !== "443")) return null;
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

function quoteContainsValue(quote, value) {
  if (typeof quote !== "string" || !quote.trim()) return false;
  if (typeof value === "number" && Number.isFinite(value)) {
    const tokens = quote.match(/(?<![\d.,])[-+]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?![\d.,])/g) ?? [];
    return tokens.some((token) => Number(token.replace(",", ".")) === value);
  }
  return typeof value === "string" && quote.normalize("NFKC").toLowerCase().includes(value.normalize("NFKC").toLowerCase());
}

function locatorIsValid(locator) {
  return Boolean(locator && (
    (locator.type === "pdf" && Number.isInteger(locator.page) && locator.page > 0) ||
    (locator.type === "html" && typeof locator.selector === "string" && locator.selector.trim())
  ));
}

export function accountClaimFingerprint(record, spec, configurationId = null) {
  const material = [
    record.id,
    spec.name ?? spec.key ?? "",
    String(spec.value),
    spec.unit ?? "",
    configurationId ?? spec.provenance?.configurationId ?? "model-level",
    spec.sourceId ?? spec.provenance?.sourceId ?? "",
  ].join("|");
  return createHash("sha256").update(material).digest("hex").slice(0, 24);
}

function collectClaims(record) {
  const claims = [];
  const append = (specs, configurationId = null) => {
    for (const spec of Array.isArray(specs) ? specs : []) {
      if (spec && typeof spec === "object") {
        claims.push({ spec, configurationId: configurationId ?? spec.provenance?.configurationId ?? null });
      }
    }
  };
  append(record.specifications);
  append(record.specs);
  for (const variant of [...(record.variants ?? []), ...(record.configurations ?? [])]) {
    if (!variant || typeof variant !== "object") continue;
    append(variant.specifications, variant.id ?? null);
    append(variant.specs, variant.id ?? null);
  }
  return claims;
}

/**
 * Read-only bridge from Accounts to the canonical Roboscopia catalogs.
 * It accepts robots.json (shared Source Registry), automated evidence packages,
 * and human verification decisions. It never mutates catalog data or approves claims.
 */
export function evaluateAccountVerification({ record, sourceRegistry, evidencePackages, decisions }) {
  const problems = [];
  if (!record || typeof record.id !== "string" || !record.id) {
    return { eligible: false, problems: ["MODEL_RECORD_INVALID"], claimsChecked: 0, catalogMutationAllowed: false };
  }
  if (!Array.isArray(sourceRegistry?.sources)) problems.push("SOURCE_REGISTRY_UNAVAILABLE");
  if (!Array.isArray(evidencePackages)) problems.push("EVIDENCE_PACKAGES_UNAVAILABLE");
  if (!Array.isArray(decisions)) problems.push("VERIFICATION_DECISIONS_UNAVAILABLE");

  const sources = new Map((sourceRegistry?.sources ?? []).filter((item) => item && typeof item.id === "string").map((item) => [item.id, item]));
  const packages = Array.isArray(evidencePackages) ? evidencePackages : [];
  const reviews = Array.isArray(decisions) ? decisions : [];
  const claims = collectClaims(record);
  if (!claims.length) problems.push("MODEL_HAS_NO_SPECIFICATIONS");

  for (const { spec, configurationId } of claims) {
    const label = String(spec.name ?? spec.key ?? "specification");
    const sourceId = spec.sourceId ?? spec.provenance?.sourceId;
    if (typeof sourceId !== "string" || !sourceId) {
      problems.push(`${label}: SOURCE_ID_MISSING`);
      continue;
    }
    const source = sources.get(sourceId);
    if (!source) {
      problems.push(`${label}: SOURCE_NOT_IN_CANONICAL_REGISTRY`);
      continue;
    }
    const sourceUrl = canonicalHttps(source.url);
    if (!sourceUrl || !AUTHORITIES.has(source.authorityTier) || source.reviewStatus !== "verified") {
      problems.push(`${label}: SOURCE_NOT_VERIFIED_PRIMARY_HTTPS`);
    }
    const rights = source.rights;
    if (rights?.processingPermitted !== true || typeof rights.reviewedBy !== "string" || !rights.reviewedBy.trim() ||
        !Number.isFinite(Date.parse(rights.reviewedAt ?? "")) || typeof rights.basis !== "string" || !rights.basis.trim()) {
      problems.push(`${label}: PROCESSING_RIGHTS_NOT_CLEARED`);
    }

    const claimId = accountClaimFingerprint(record, spec, configurationId);
    const matchingPackages = packages.filter((item) => item?.claimId === claimId && item?.modelId === record.id &&
      (item.configurationId ?? null) === (configurationId ?? null));
    const validPackages = matchingPackages.filter((item) => {
      const packageUrl = canonicalHttps(item.source?.url);
      const extraction = item.extraction ?? {};
      const document = item.document ?? {};
      return item.source?.sourceId === sourceId && packageUrl === sourceUrl &&
        item.source?.authority === source.authorityTier && item.source?.rights?.processingPermitted === true &&
        SHA256.test(document.sha256 ?? "") && typeof document.revision === "string" && document.revision.trim() &&
        Number.isFinite(Date.parse(document.capturedAt ?? "")) &&
        comparable(extraction.value) === comparable(spec.value) && (extraction.unit ?? "") === (spec.unit ?? "") &&
        quoteContainsValue(extraction.quote, spec.value) && locatorIsValid(extraction.locator) &&
        PARSERS.has(extraction.parser?.name) && typeof extraction.parser?.version === "string" && extraction.parser.version.trim();
    });
    if (!validPackages.length) {
      problems.push(`${label}: EXACT_EVIDENCE_PACKAGE_MISSING_OR_INVALID`);
      continue;
    }
    const approved = reviews.some((decision) => decision?.claimId === claimId && decision?.sourceId === sourceId &&
      decision.outcome === "supported" && typeof decision.evidenceLocator === "string" && decision.evidenceLocator.trim() &&
      typeof decision.reviewer === "string" && decision.reviewer.trim() && Number.isFinite(Date.parse(decision.reviewedAt ?? "")) &&
      validPackages.some((item) => decision.evidenceLocator === JSON.stringify(item.extraction.locator) ||
        decision.evidenceLocator === item.extraction.locator.selector ||
        (item.extraction.locator.type === "pdf" && decision.evidenceLocator === `page:${item.extraction.locator.page}`)));
    if (!approved) problems.push(`${label}: HUMAN_SUPPORTED_DECISION_MISSING_OR_LOCATOR_MISMATCH`);
  }

  return { eligible: problems.length === 0, problems, claimsChecked: claims.length, catalogMutationAllowed: false };
}
