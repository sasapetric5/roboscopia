/**
 * Roboscopia Media Asset Registry.
 *
 * Append-only, asset-scoped audit ledger. This module records identity and
 * links reviewed rights decisions; it does not fetch, download, grant rights,
 * or publish media. Every media item is a separate record.
 */
import { createHash } from "node:crypto";

export const MEDIA_ASSET_REGISTRY_SCHEMA_VERSION = "1.0.0";
const MEDIA_TYPES = new Set(["TEXT", "IMAGE", "VIDEO"]);
const RIGHTS_STATES = new Set(["APPROVED", "RESTRICTED", "QUARANTINED", "PROHIBITED"]);
const SHA256 = /^[a-f0-9]{64}$/i;

function requiredText(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(field + " must be a non-empty string");
  }
  return value.trim();
}

function validHttps(value, field) {
  const raw = requiredText(value, field);
  let url;
  try { url = new URL(raw); } catch { throw new TypeError(field + " must be a valid HTTPS URL"); }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
    throw new TypeError(field + " must be a valid HTTPS URL without credentials");
  }
  return url.href;
}

function validTimestamp(value, field) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new TypeError(field + " must be a valid timestamp");
  }
  return new Date(value).toISOString();
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function stableJson(value) {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + stableJson(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

function assertRegistry(registry) {
  if (!registry || registry.schemaVersion !== MEDIA_ASSET_REGISTRY_SCHEMA_VERSION ||
      !Array.isArray(registry.events)) {
    throw new TypeError("A supported Media Asset Registry is required");
  }
  const errors = validateMediaAssetRegistry(registry);
  if (errors.length) throw new Error("Registry integrity failure: " + errors.join("; "));
}

export function createMediaAssetRegistry() {
  return { schemaVersion: MEDIA_ASSET_REGISTRY_SCHEMA_VERSION, events: [] };
}

function appendEvent(registry, eventData) {
  const previous = registry.events.at(-1);
  if (registry.events.some(existing => existing.eventId === eventData.eventId)) {
    throw new Error("Event ID must be unique");
  }
  if (previous && Date.parse(eventData.occurredAt) < Date.parse(previous.occurredAt)) {
    throw new Error("Event timestamp cannot precede the previous ledger event");
  }
  const event = {
    sequence: registry.events.length + 1,
    previousEventHash: previous?.eventHash ?? null,
    ...eventData
  };
  event.eventHash = digest(stableJson(event));
  return {
    registry: {
      schemaVersion: registry.schemaVersion,
      events: [...registry.events, event]
    },
    event
  };
}

export function registerMediaAsset(registry, input = {}) {
  assertRegistry(registry);
  const sourceId = requiredText(input.sourceId, "sourceId");
  const mediaType = requiredText(input.mediaType, "mediaType").toUpperCase();
  if (!MEDIA_TYPES.has(mediaType)) throw new RangeError("mediaType must be TEXT, IMAGE or VIDEO");
  const assetUrl = validHttps(input.assetUrl, "assetUrl");
  const contentSha256 = requiredText(input.contentSha256, "contentSha256").toLowerCase();
  if (!SHA256.test(contentSha256)) throw new TypeError("contentSha256 must be a SHA-256 hex digest");
  const discoveredAt = validTimestamp(input.discoveredAt ?? new Date().toISOString(), "discoveredAt");
  const sourceDocumentId = input.sourceDocumentId == null ? null : requiredText(input.sourceDocumentId, "sourceDocumentId");
  const assetId = "media_" + digest([sourceId, mediaType, assetUrl, contentSha256].join("\n")).slice(0, 32);
  const existing = registry.events.find(event => event.type === "ASSET_REGISTERED" && event.assetId === assetId);
  if (existing) {
    return { registry, event: existing, duplicate: true };
  }
  const eventData = {
    type: "ASSET_REGISTERED",
    eventId: "evt_" + digest(assetId + "\n" + discoveredAt).slice(0, 32),
    occurredAt: discoveredAt,
    assetId,
    sourceId,
    sourceDocumentId,
    mediaType,
    assetUrl,
    contentSha256,
    rightsState: "QUARANTINED",
    rightsDecisionRef: null,
    publicationEligible: false
  };
  const result = appendEvent(registry, eventData);
  return { ...result, duplicate: false };
}

export function appendMediaAssetRightsDecision(registry, input = {}) {
  assertRegistry(registry);
  const assetId = requiredText(input.assetId, "assetId");
  const decisionRef = requiredText(input.decisionRef, "decisionRef");
  const rightsState = requiredText(input.rightsState, "rightsState").toUpperCase();
  if (!RIGHTS_STATES.has(rightsState)) throw new RangeError("rightsState is not supported");
  const decision = input.decision;
  const asset = getMediaAsset(registry, assetId);
  if (!asset) throw new Error("Unknown media asset: " + assetId);
  if (!decision || decision.assetId !== assetId || decision.mediaType !== asset.mediaType) {
    throw new Error("Rights decision must identify the exact registered asset and media type");
  }
  if (decision.status !== rightsState) {
    throw new Error("rightsState must match the linked rights decision status");
  }
  if (decision.catalogMutationAllowed !== false) {
    throw new Error("Linked rights decision must explicitly forbid catalog mutation");
  }
  const decisionSnapshotHash = digest(stableJson(decision));
  if (decisionRef.startsWith("sha256:") && decisionRef !== "sha256:" + decisionSnapshotHash) {
    throw new Error("Decision reference does not match the decision snapshot");
  }
  const existingDecision = registry.events.find(event =>
    event.type === "RIGHTS_DECISION_LINKED" &&
    event.assetId === assetId &&
    event.decisionRef === decisionRef
  );
  if (existingDecision) {
    const sameSnapshot = existingDecision.decisionSnapshotHash === decisionSnapshotHash;
    if (!sameSnapshot) throw new Error("Decision reference already exists with a different decision snapshot");
    return { registry, event: existingDecision, duplicate: true };
  }
  const occurredAt = validTimestamp(input.occurredAt ?? new Date().toISOString(), "occurredAt");
  const latest = [...registry.events].reverse().find(event => event.assetId === assetId && event.type === "RIGHTS_DECISION_LINKED");
  const eventData = {
    type: "RIGHTS_DECISION_LINKED",
    eventId: "evt_" + digest([assetId, decisionRef, occurredAt, String(registry.events.length + 1)].join("\n")).slice(0, 32),
    occurredAt,
    assetId,
    decisionRef,
    decisionSnapshotHash,
    rightsState,
    policyVersion: requiredText(decision.policyVersion, "decision.policyVersion"),
    reasonCodes: Array.isArray(decision.reasonCodes) ? [...decision.reasonCodes] : [],
    reviewedBy: decision.evidence?.reviewedBy ?? null,
    reviewedAt: decision.evidence?.reviewedAt ?? null,
    previousDecisionRef: latest?.decisionRef ?? null,
    publicationEligible: false
  };
  return { ...appendEvent(registry, eventData), duplicate: false };
}

export function getMediaAsset(registry, assetId) {
  if (!registry || !Array.isArray(registry.events)) return null;
  const registration = registry.events.find(event => event.type === "ASSET_REGISTERED" && event.assetId === assetId);
  if (!registration) return null;
  const decisions = registry.events.filter(event => event.type === "RIGHTS_DECISION_LINKED" && event.assetId === assetId);
  const latest = decisions.at(-1) ?? null;
  return {
    ...registration,
    rightsState: latest?.rightsState ?? "QUARANTINED",
    rightsDecisionRef: latest?.decisionRef ?? null,
    publicationEligible: false,
    decisionHistory: decisions.map(event => ({
      decisionRef: event.decisionRef,
      rightsState: event.rightsState,
      occurredAt: event.occurredAt,
      policyVersion: event.policyVersion,
      reasonCodes: [...event.reasonCodes],
      reviewedBy: event.reviewedBy ?? null,
      reviewedAt: event.reviewedAt ?? null,
      previousDecisionRef: event.previousDecisionRef ?? null
    }))
  };
}

export function validateMediaAssetRegistry(registry) {
  const errors = [];
  if (!registry || registry.schemaVersion !== MEDIA_ASSET_REGISTRY_SCHEMA_VERSION || !Array.isArray(registry.events)) {
    return ["Unsupported registry schema or missing events array."];
  }
  const registered = new Map();
  const latestDecisionRefs = new Map();
  const seenDecisionRefs = new Map();
  const seenEventIds = new Set();
  let previousHash = null;
  let previousOccurredAt = null;
  for (let index = 0; index < registry.events.length; index += 1) {
    const event = registry.events[index];
    if (!event || event.sequence !== index + 1) errors.push("Event sequence is not contiguous at index " + index + ".");
    if ((event?.previousEventHash ?? null) !== previousHash) errors.push("Previous event hash mismatch at sequence " + (index + 1) + ".");
    if (typeof event?.eventId !== "string" || !event.eventId.trim() || seenEventIds.has(event.eventId)) {
      errors.push("Missing or duplicate event ID at sequence " + (index + 1) + ".");
    } else {
      seenEventIds.add(event.eventId);
    }
    const occurredAtMs = typeof event?.occurredAt === "string" ? Date.parse(event.occurredAt) : NaN;
    if (!Number.isFinite(occurredAtMs)) {
      errors.push("Invalid event timestamp at sequence " + (index + 1) + ".");
    } else {
      if (previousOccurredAt !== null && occurredAtMs < previousOccurredAt) {
        errors.push("Event timestamp order violation at sequence " + (index + 1) + ".");
      }
      previousOccurredAt = occurredAtMs;
    }
    const { eventHash, ...hashable } = event ?? {};
    const expectedHash = digest(stableJson(hashable));
    if (eventHash !== expectedHash) errors.push("Event hash mismatch at sequence " + (index + 1) + ".");
    if (event?.type === "ASSET_REGISTERED") {
      if (registered.has(event.assetId)) errors.push("Duplicate asset registration: " + event.assetId + ".");
      registered.set(event.assetId, event);
      const expectedAssetId = typeof event.sourceId === "string" && MEDIA_TYPES.has(event.mediaType) &&
        typeof event.assetUrl === "string" && typeof event.contentSha256 === "string"
        ? "media_" + digest([event.sourceId, event.mediaType, event.assetUrl, event.contentSha256].join("\n")).slice(0, 32)
        : null;
      if (!MEDIA_TYPES.has(event.mediaType) || !SHA256.test(event.contentSha256 ?? "") ||
          !/^https:\/\//i.test(event.assetUrl ?? "") || !event.sourceId ||
          event.assetId !== expectedAssetId) {
        errors.push("Invalid asset identity at sequence " + (index + 1) + ".");
      }
      if (event.rightsState !== "QUARANTINED" || event.publicationEligible !== false ||
          event.rightsDecisionRef !== null) {
        errors.push("New assets must start quarantined and unpublished.");
      }
    } else if (event?.type === "RIGHTS_DECISION_LINKED") {
      if (!registered.has(event.assetId)) errors.push("Rights decision precedes asset registration at sequence " + (index + 1) + ".");
      if (!RIGHTS_STATES.has(event.rightsState) || event.publicationEligible !== false ||
          !SHA256.test(event.decisionSnapshotHash ?? "")) {
        errors.push("Invalid rights decision event at sequence " + (index + 1) + ".");
      }
      const expectedPreviousDecisionRef = latestDecisionRefs.get(event.assetId) ?? null;
      if ((event.previousDecisionRef ?? null) !== expectedPreviousDecisionRef) {
        errors.push("Previous decision reference mismatch at sequence " + (index + 1) + ".");
      }
      if (typeof event.decisionRef === "string" && event.decisionRef.startsWith("sha256:") &&
          event.decisionRef !== "sha256:" + event.decisionSnapshotHash) {
        errors.push("Decision reference does not bind to snapshot at sequence " + (index + 1) + ".");
      }
      const refsForAsset = seenDecisionRefs.get(event.assetId) ?? new Set();
      if (typeof event.decisionRef !== "string" || !event.decisionRef.trim() || refsForAsset.has(event.decisionRef)) {
        errors.push("Missing or duplicate decision reference at sequence " + (index + 1) + ".");
      } else {
        refsForAsset.add(event.decisionRef);
        seenDecisionRefs.set(event.assetId, refsForAsset);
        latestDecisionRefs.set(event.assetId, event.decisionRef);
      }
      if (event.rightsState !== "QUARANTINED" &&
          (typeof event.reviewedBy !== "string" || !event.reviewedBy.trim() ||
           typeof event.reviewedAt !== "string" || !Number.isFinite(Date.parse(event.reviewedAt)))) {
        errors.push("Reviewed rights decisions require reviewer identity and timestamp at sequence " + (index + 1) + ".");
      }
    } else {
      errors.push("Unsupported event type at sequence " + (index + 1) + ".");
    }
    previousHash = eventHash ?? null;
  }
  return errors;
}
