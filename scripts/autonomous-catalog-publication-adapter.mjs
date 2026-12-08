import { createHash } from "node:crypto";
import { createAtomicCatalogPublisher } from "./atomic-catalog-publisher.mjs";
import { auditDatabase } from "./data-quality-audit.mjs";

const SAFE_ID = /^[a-z0-9][a-z0-9._-]{0,119}$/i;
const HASH = /^[a-f0-9]{64}$/i;
const ALLOWED_SPEC_STATUSES = new Set([
  "source_linked_unverified",
  "verified",
  "conflicting",
  "outdated",
  "missing_source",
  "rejected",
]);

function isHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * Canonical catalog validator compatible with data/robots.json and standalone catalog files.
 * Rejects duplicate IDs and any schema/provenance/reference errors reported by auditDatabase.
 */
export function validateCanonicalCatalog(database) {
  if (!database || typeof database !== "object" || Array.isArray(database)) {
    return { valid: false, reason: "INVALID_CATALOG_ROOT" };
  }
  if (typeof database.schemaVersion !== "string" || !database.schemaVersion.trim()) {
    return { valid: false, reason: "MISSING_SCHEMA_VERSION" };
  }
  if (!Array.isArray(database.records)) {
    return { valid: false, reason: "MISSING_RECORDS_ARRAY" };
  }
  const ids = new Set();
  for (const item of database.records) {
    if (!item || typeof item !== "object" || !SAFE_ID.test(item.id ?? "") || ids.has(item.id)) {
      return { valid: false, reason: "INVALID_OR_DUPLICATE_RECORD_ID" };
    }
    ids.add(item.id);
  }
  const hasCanonicalRegistries = Boolean(
    database.manufacturers || database.families || database.categories || database.sources
  );
  if (hasCanonicalRegistries) {
    const report = auditDatabase(database);
    return { valid: report.counts.error === 0, report };
  }
  return { valid: true };
}

function buildSpecificationsFromClaims(id, claims, sourceVerificationReport) {
  if (!Array.isArray(claims) || claims.length === 0) return null;
  const claimMap = new Map((sourceVerificationReport?.claims ?? []).map(item => [item.claimId, item]));
  const built = [];
  for (const claim of claims) {
    const verified = claimMap.get(claim.claimId);
    const name = typeof claim.specification === "string" && claim.specification.trim()
      ? claim.specification.trim()
      : typeof verified?.specification === "string" && verified.specification.trim()
        ? verified.specification.trim()
        : null;
    const value = claim.value !== undefined ? claim.value : verified?.value;
    if (!name || value === undefined || value === null || value === "") return null;
    const status = verified?.verificationStatus;
    const verificationStatus = ALLOWED_SPEC_STATUSES.has(status) && status !== "verified"
      ? status
      : (status === "verified" && verified?.outcome === "supported" && verified?.reviewedAt ? "verified" : "source_linked_unverified");
    built.push({
      name,
      value,
      unit: claim.unit ?? verified?.unit ?? "",
      ...(claim.sourceUrl ? { source: claim.sourceUrl } : {}),
      ...(claim.sourceId ? { sourceId: claim.sourceId } : {}),
      provenance: {
        sourceId: claim.sourceId ?? null,
        verificationStatus,
        checkedAt: verificationStatus === "verified" ? verified.reviewedAt : null,
        applicableModelId: id,
        configurationId: claim.configurationId ?? verified?.configurationId ?? null,
        notes: verified?.evidenceLocator ? `Evidence locator: ${verified.evidenceLocator}` : "Source-linked specification.",
      },
    });
  }
  return built;
}

function buildMediaFromClearedAssets(mediaAssets, rightsDecisions, mediaOperationDecisions) {
  if (!Array.isArray(mediaAssets)) return null;
  if (mediaAssets.length === 0) return [];
  const built = [];
  for (const asset of mediaAssets) {
    if (!isHttpsUrl(asset?.url ?? "")) return null;
    const direct = (rightsDecisions ?? []).find(item =>
      item?.assetId === asset.id && item?.operation === "PUBLIC_DISPLAY" &&
      item?.decision?.status === "APPROVED" &&
      item?.decision?.evidence?.documentId === asset.documentId &&
      item?.decision?.evidence?.evidenceSha256?.toLowerCase() === String(asset.sha256 ?? "").toLowerCase()
    );
    const scoped = (mediaOperationDecisions ?? []).find(item =>
      item?.operation === "commercial_display" && item?.status === "APPROVED" &&
      item?.asset?.assetId === asset.id && item?.asset?.documentId === asset.documentId &&
      item?.asset?.sha256?.toLowerCase() === String(asset.sha256 ?? "").toLowerCase()
    );
    if (!direct && !scoped) return null;
    built.push({
      type: typeof asset.type === "string" && asset.type.trim() ? asset.type.trim() : "primary",
      url: asset.url,
      assetId: asset.id,
      documentId: asset.documentId,
      sha256: asset.sha256.toLowerCase(),
      ...(asset.sourceId ? { sourceId: asset.sourceId } : {}),
      ...(asset.sourceUrl && isHttpsUrl(asset.sourceUrl) ? { sourceUrl: asset.sourceUrl } : {}),
      rightsStatus: "cleared",
    });
  }
  return built;
}

/**
 * Resolves and validates a canonical catalog record without inventing missing fields.
 * Returns { ok: true, record } or { ok: false, reasonCodes, missingFields, message }.
 */
export function resolveCanonicalCatalogRecord({
  candidate,
  record,
  sourceVerificationReport,
  rightsDecisions = [],
  mediaOperationDecisions = [],
} = {}) {
  const sourceRecord = record ?? candidate?.record ?? candidate?.canonicalRecord ?? candidate;
  const candidateId = candidate?.id ?? sourceRecord?.id;
  if (!sourceRecord || typeof sourceRecord !== "object" || Array.isArray(sourceRecord)) {
    return {
      ok: false,
      reasonCodes: ["CANONICAL_RECORD_MISSING"],
      missingFields: ["record"],
      message: "Canonical catalog record is missing and cannot be invented.",
    };
  }
  if (typeof sourceRecord.id === "string" && typeof candidateId === "string" && sourceRecord.id !== candidateId) {
    return {
      ok: false,
      reasonCodes: ["CANONICAL_RECORD_ID_MISMATCH"],
      missingFields: ["id"],
      message: `Canonical record id "${sourceRecord.id}" does not match candidate id "${candidateId}".`,
    };
  }
  const id = sourceRecord.id ?? candidateId;
  const missingFields = [];
  if (typeof id !== "string" || !SAFE_ID.test(id)) missingFields.push("id");
  if (typeof sourceRecord.manufacturer !== "string" || !sourceRecord.manufacturer.trim()) missingFields.push("manufacturer");
  if (typeof sourceRecord.model !== "string" || !sourceRecord.model.trim()) missingFields.push("model");
  if (typeof sourceRecord.category !== "string" || !sourceRecord.category.trim()) missingFields.push("category");

  let specifications = Array.isArray(sourceRecord.specifications)
    ? structuredClone(sourceRecord.specifications)
    : buildSpecificationsFromClaims(id, candidate?.claims, sourceVerificationReport);
  if (!Array.isArray(specifications)) {
    missingFields.push("specifications");
  }

  let media = Array.isArray(sourceRecord.media)
    ? structuredClone(sourceRecord.media)
    : (candidate && Array.isArray(candidate.mediaAssets)
      ? buildMediaFromClearedAssets(candidate.mediaAssets, rightsDecisions, mediaOperationDecisions)
      : null);
  if (!Array.isArray(media)) {
    missingFields.push("media");
  }

  if (missingFields.length > 0) {
    return {
      ok: false,
      reasonCodes: ["CANONICAL_RECORD_INCOMPLETE"],
      missingFields,
      message: `Missing required canonical catalog fields: ${missingFields.join(", ")}`,
    };
  }

  if (Array.isArray(candidate?.claims) && candidate.claims.length > 0 && specifications.length === 0) {
    return {
      ok: false,
      reasonCodes: ["CANONICAL_SPECIFICATIONS_MISSING"],
      missingFields: ["specifications"],
      message: "Candidate has technical claims but canonical record specifications are empty.",
    };
  }

  for (let i = 0; i < specifications.length; i += 1) {
    const spec = specifications[i];
    if (!spec || typeof spec !== "object" || typeof spec.name !== "string" || !spec.name.trim() ||
        !spec.provenance || typeof spec.provenance !== "object" ||
        spec.provenance.applicableModelId !== id ||
        !ALLOWED_SPEC_STATUSES.has(spec.provenance.verificationStatus)) {
      return {
        ok: false,
        reasonCodes: ["CANONICAL_PROVENANCE_INVALID"],
        missingFields: [`specifications[${i}].provenance`],
        message: `Canonical specification[${i}] has missing or mismatched provenance.`,
      };
    }
    if (spec.provenance.verificationStatus === "verified" && !spec.provenance.checkedAt) {
      return {
        ok: false,
        reasonCodes: ["CANONICAL_PROVENANCE_UNCHECKED"],
        missingFields: [`specifications[${i}].provenance.checkedAt`],
        message: `Verified specification[${i}] requires checkedAt timestamp.`,
      };
    }
  }

  if (Array.isArray(candidate?.mediaAssets) && candidate.mediaAssets.length > 0 && media.length === 0) {
    return {
      ok: false,
      reasonCodes: ["CANONICAL_MEDIA_MISSING"],
      missingFields: ["media"],
      message: "Candidate declares mediaAssets but canonical record media array is empty.",
    };
  }

  const assets = Array.isArray(candidate?.mediaAssets) ? candidate.mediaAssets : [];
  if (media.length !== assets.length) {
    return { ok: false, reasonCodes: ["CANONICAL_MEDIA_ASSET_SET_MISMATCH"],
      missingFields: ["media asset identity"],
      message: "Every published media item must map one-to-one to a candidate asset with an exact rights decision." };
  }
  const usedAssetIds = new Set();
  for (let i = 0; i < media.length; i += 1) {
    const item = media[i];
    const asset = assets.find(entry => entry?.id === item?.assetId);
    const direct = (rightsDecisions ?? []).filter(entry => entry?.assetId === asset?.id && entry?.operation === "PUBLIC_DISPLAY");
    const scoped = (mediaOperationDecisions ?? []).filter(entry => entry?.operation === "commercial_display" && entry?.asset?.assetId === asset?.id);
    const directApproved = direct.length === 1 && direct[0]?.decision?.status === "APPROVED" &&
      direct[0]?.decision?.operation === "PUBLIC_DISPLAY" && direct[0]?.decision?.evidence?.assetId === asset?.id &&
      direct[0]?.decision?.evidence?.documentId === asset?.documentId && HASH.test(asset?.sha256 ?? "") &&
      direct[0]?.decision?.evidence?.evidenceSha256?.toLowerCase() === asset.sha256.toLowerCase();
    const scopedApproved = scoped.length === 1 && scoped[0]?.status === "APPROVED" &&
      scoped[0]?.asset?.documentId === asset?.documentId && HASH.test(asset?.sha256 ?? "") &&
      scoped[0]?.asset?.sha256?.toLowerCase() === asset.sha256.toLowerCase();
    const exactIdentity = Boolean(asset && !usedAssetIds.has(asset.id) && item?.documentId === asset.documentId &&
      item?.sha256?.toLowerCase() === asset.sha256?.toLowerCase() && item?.url === asset.url && isHttpsUrl(item.url));
    if (!item || typeof item !== "object" || item.rightsStatus !== "cleared" || !exactIdentity ||
        Number(directApproved) + Number(scopedApproved) !== 1) {
      return { ok: false, reasonCodes: ["CANONICAL_MEDIA_RIGHTS_BINDING_INVALID"],
        missingFields: ["media[" + i + "].assetId/documentId/sha256/rights decision"],
        message: "Canonical media item is not bound to one exact, approved asset/document/hash/scope decision." };
    }
    usedAssetIds.add(asset.id);
  }

  const normalized = {
    ...(sourceRecord.family !== undefined ? { family: sourceRecord.family } : {}),
    ...(sourceRecord.familyId !== undefined ? { familyId: sourceRecord.familyId } : {}),
    ...(sourceRecord.manufacturerId !== undefined ? { manufacturerId: sourceRecord.manufacturerId } : {}),
    ...(sourceRecord.generation !== undefined ? { generation: sourceRecord.generation } : {}),
    ...(sourceRecord.generationId !== undefined ? { generationId: sourceRecord.generationId } : {}),
    ...(sourceRecord.introducedYear !== undefined ? { introducedYear: sourceRecord.introducedYear } : {}),
    ...(sourceRecord.variant !== undefined ? { variant: sourceRecord.variant } : {}),
    ...(sourceRecord.summary !== undefined ? { summary: sourceRecord.summary } : {}),
    ...(sourceRecord.summarySr !== undefined ? { summarySr: sourceRecord.summarySr } : {}),
    ...(Array.isArray(sourceRecord.applications) ? { applications: structuredClone(sourceRecord.applications) } : {}),
    ...(Array.isArray(sourceRecord.strengths) ? { strengths: structuredClone(sourceRecord.strengths) } : {}),
    ...(Array.isArray(sourceRecord.limitations) ? { limitations: structuredClone(sourceRecord.limitations) } : {}),
    ...(Array.isArray(sourceRecord.sources) ? { sources: structuredClone(sourceRecord.sources) } : {}),
    ...(sourceRecord.mediaStatus !== undefined ? { mediaStatus: sourceRecord.mediaStatus } : {}),
    ...(Array.isArray(sourceRecord.configurations) ? { configurations: structuredClone(sourceRecord.configurations) } : {}),
    ...(Array.isArray(sourceRecord.videos) ? { videos: structuredClone(sourceRecord.videos) } : {}),
    id,
    manufacturer: sourceRecord.manufacturer.trim(),
    model: sourceRecord.model.trim(),
    category: sourceRecord.category.trim(),
    specifications,
    media,
  };

  return { ok: true, record: normalized };
}

/**
 * Connects the autonomous publication controller/orchestrator to createAtomicCatalogPublisher
 * while keeping SHA-256 checking, canonical validation, locking and fail-closed quarantine intact.
 */
export function createAtomicCatalogPublisherAdapter({
  catalogPath,
  lockPath,
  publicRoot,
  validateCatalog = validateCanonicalCatalog,
} = {}) {
  const atomicPublish = createAtomicCatalogPublisher({
    catalogPath,
    lockPath,
    publicRoot,
    validateCatalog,
  });

  return async function publish({
    readiness,
    record,
    candidate,
    sourceVerificationReport,
    rightsDecisions,
    mediaOperationDecisions,
    expectedCatalogSha256,
  } = {}) {
    const resolved = resolveCanonicalCatalogRecord({
      candidate,
      record,
      sourceVerificationReport,
      rightsDecisions,
      mediaOperationDecisions,
    });
    if (!resolved.ok) {
      return {
        success: false,
        quarantineRequired: true,
        publicationAttempted: false,
        reasonCodes: resolved.reasonCodes,
        missingFields: resolved.missingFields,
        reason: resolved.message,
      };
    }

    if (!HASH.test(expectedCatalogSha256 ?? "")) {
      return { success: false, quarantineRequired: true, publicationAttempted: false,
        reasonCodes: ["CATALOG_READINESS_SNAPSHOT_MISSING"],
        reason: "A valid catalog SHA-256 snapshot captured before readiness evaluation is required." };
    }

    try {
      return await atomicPublish({
        record: resolved.record,
        readiness,
        expectedCatalogSha256,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const codeMatch = message.match(/^([A-Z0-9_]+)/);
      return {
        success: false,
        quarantineRequired: true,
        publicationAttempted: true,
        reasonCodes: [codeMatch ? codeMatch[1] : "ATOMIC_PUBLICATION_FAILED"],
        reason: message,
      };
    }
  };
}
