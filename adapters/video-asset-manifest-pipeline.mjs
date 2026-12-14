import { createHash } from "node:crypto";
import {
  evaluateVideoPublicationScope,
  VIDEO_PUBLICATION_OPERATIONS,
} from "../scripts/video-publication-policy.mjs";

const HASH = /^[a-f0-9]{64}$/i;
const MAX_VIDEO_BYTES = 512 * 1024 * 1024;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonBlank = value => typeof value === "string" && value.trim().length > 0;
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const canonical = value => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (isRecord(value)) return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value);
};
const fail = (code, message) => ({
  ok: false,
  status: "QUARANTINED",
  reasonCodes: [code],
  message,
  downloadPerformed: false,
  uploadPerformed: false,
  transcodePerformed: false,
  publicationEligible: false,
  catalogMutationAllowed: false,
});

function inspectContainer(bytes) {
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = bytes.subarray(8, 12).toString("ascii");
    return { container: "ISO-BMFF", mimeType: brand === "qt  " ? "video/quicktime" : "video/mp4", brand };
  }
  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) {
    return { container: "Matroska/WebM", mimeType: "video/webm", brand: null };
  }
  return null;
}

/**
 * Builds an immutable metadata manifest for already supplied video bytes.
 * The caller must acquire bytes through a separately authorized path. This
 * adapter never fetches, downloads, stores, transcodes, uploads or publishes.
 */
export function buildVideoAssetManifest({
  source,
  document,
  assetBytes,
  operations,
  contextByOperation = {},
  now = new Date().toISOString(),
} = {}) {
  if (!source || !isRecord(source) || !document || !isRecord(document)) {
    return fail("VIDEO_SOURCE_AND_DOCUMENT_REQUIRED", "An exact canonical source and video document are required.");
  }
  if (!nonBlank(source.id) || !nonBlank(document.assetId) || !nonBlank(document.id) || document.sourceId !== source.id) {
    return fail("VIDEO_ASSET_SOURCE_IDENTITY_MISMATCH", "The source and document must carry exact IDs, and the document must reference that canonical source.");
  }
  if (!isRecord(contextByOperation)) {
    return fail("VIDEO_OPERATION_CONTEXT_INVALID", "Operation contexts must be supplied as a keyed object.");
  }
  if (!Buffer.isBuffer(assetBytes) && !(assetBytes instanceof Uint8Array)) {
    return fail("VIDEO_BYTES_REQUIRED", "Provide the already acquired local video bytes; this pipeline does not fetch media.");
  }
  const bytes = Buffer.isBuffer(assetBytes)
    ? assetBytes
    : Buffer.from(assetBytes.buffer, assetBytes.byteOffset, assetBytes.byteLength);
  if (bytes.length < 12 || bytes.length > MAX_VIDEO_BYTES) {
    return fail("VIDEO_SIZE_OUT_OF_RANGE", "Video bytes must be between 12 bytes and 512 MiB.");
  }
  if (!nonBlank(now) || !Number.isFinite(Date.parse(now))) {
    return fail("INVALID_DECISION_TIMESTAMP", "A valid decision timestamp is required.");
  }
  if (!Array.isArray(operations) || operations.length === 0 ||
      operations.some(operation => !VIDEO_PUBLICATION_OPERATIONS.includes(operation)) ||
      new Set(operations).size !== operations.length) {
    return fail("VIDEO_OPERATIONS_MUST_BE_EXPLICIT", "Provide a non-empty list of unique, supported video operations.");
  }
  const actualHash = sha256(bytes);
  if (!HASH.test(document.sha256 ?? "") || actualHash !== document.sha256.toLowerCase()) {
    return fail("VIDEO_CONTENT_HASH_MISMATCH", "The supplied bytes do not match the registered video SHA-256.");
  }
  const detected = inspectContainer(bytes);
  if (!detected || detected.mimeType !== document.mimeType) {
    return fail("VIDEO_CONTAINER_MIME_MISMATCH", "The container signature does not match the declared video MIME type.");
  }
  if (!(document.mediaType === "video" || /^video\//i.test(document.mimeType))) {
    return fail("VIDEO_ASSET_TYPE_REQUIRED", "Only assets explicitly identified as video can enter this pipeline.");
  }
  const rightsDecisionRef = document.rightsEvidence?.decisionRef;
  if (!nonBlank(rightsDecisionRef)) {
    return fail("VIDEO_RIGHTS_DECISION_REFERENCE_REQUIRED", "A stable reference to the asset-scoped video rights decision is required.");
  }

  const decisions = operations.map(operation => evaluateVideoPublicationScope({
    source,
    document,
    operation,
    context: contextByOperation[operation] ?? {},
    now,
  }));
  const allowed = decisions.filter(decision => ["APPROVED", "RESTRICTED"].includes(decision.status));
  const blocked = decisions.filter(decision => decision.status === "QUARANTINED");
  const publicDisplayDecisions = allowed.filter(decision =>
    (decision.dependencyDecisions ?? []).some(dependency =>
      dependency.operation === "PUBLIC_DISPLAY" && ["APPROVED", "RESTRICTED"].includes(dependency.status)
    )
  );
  const status = blocked.length && allowed.length ? "PARTIALLY_ELIGIBLE" :
    blocked.length ? "QUARANTINED" :
    allowed.some(decision => decision.status === "RESTRICTED") ? "RESTRICTED" : "APPROVED_FOR_REQUESTED_OPERATIONS";
  const visualIntelligenceAsset = {
    id: document.assetId,
    kind: "video",
    type: "video",
    mimeType: document.mimeType,
    sha256: actualHash,
    sourceId: document.sourceId,
    rights: {
      decisionRef: rightsDecisionRef,
      permissions: { PUBLIC_DISPLAY: publicDisplayDecisions.length > 0 },
    },
  };
  const manifest = {
    schemaVersion: "1.0.0",
    policyVersion: "1.0.0",
    status,
    generatedAt: now,
    documentId: document.id,
    assetId: document.assetId,
    sourceId: document.sourceId,
    mimeType: document.mimeType,
    container: detected.container,
    containerBrand: detected.brand,
    sizeBytes: bytes.length,
    sha256: actualHash,
    rightsDecisionRef,
    requestedOperations: decisions.map(decision => ({
      operation: decision.operation,
      status: decision.status,
      reasonCodes: decision.reasonCodes ?? [],
      conditions: decision.conditions ?? [],
      dependencyDecisions: decision.dependencyDecisions ?? [],
    })),
    approvedOrRestrictedOperations: allowed.map(decision => decision.operation),
    quarantinedOperations: blocked.map(decision => decision.operation),
    publicDisplaySupportedBy: publicDisplayDecisions.map(decision => decision.operation),
    visualIntelligenceAsset,
    policy: {
      localBytesOnly: true,
      containerSignatureChecked: true,
      malwareScanPerformedByThisAdapter: false,
      rightsEvaluatedByVideoPublicationPolicy: true,
      downloadPerformed: false,
      uploadPerformed: false,
      transcodePerformed: false,
      thumbnailGenerated: false,
      publicationEligible: false,
      catalogMutationAllowed: false,
    },
  };
  const manifestSha256 = sha256(Buffer.from(canonical(manifest), "utf8"));
  return {
    ok: allowed.length > 0,
    status,
    reasonCodes: blocked.flatMap(decision => decision.reasonCodes ?? []),
    approvedOrRestrictedOperations: manifest.approvedOrRestrictedOperations,
    quarantinedOperations: manifest.quarantinedOperations,
    publicDisplayAllowed: publicDisplayDecisions.length > 0,
    publicationEligible: false,
    downloadPerformed: false,
    uploadPerformed: false,
    transcodePerformed: false,
    catalogMutationAllowed: false,
    manifest: { ...manifest, manifestSha256 },
  };
}

export const VIDEO_ASSET_PIPELINE_LIMITS = Object.freeze({
  maxBytes: MAX_VIDEO_BYTES,
  allowedMimeTypes: ["video/mp4", "video/quicktime", "video/webm"],
  operations: VIDEO_PUBLICATION_OPERATIONS,
});
