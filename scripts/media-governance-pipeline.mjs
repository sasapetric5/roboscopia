/**
 * Roboscopia media governance orchestration.
 *
 * Connects an already identified asset to operation-specific rights evaluation
 * and the append-only registry. It does not fetch media, infer permissions,
 * approve publication, or mutate the catalog.
 */
import { createHash } from "node:crypto";
import { evaluateMediaRightsDecision } from "./rights-media-validation-engine.mjs";
import {
  appendMediaAssetRightsDecision,
  getMediaAsset
} from "./media-asset-registry.mjs";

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

/**
 * Evaluate one operation against one exact registered asset, then append the
 * resulting decision. Missing evidence is recorded as QUARANTINED.
 */
export function evaluateAndRecordMediaRights({
  registry,
  assetId,
  source,
  rightsEvidence = null,
  operation,
  context = {},
  now = new Date().toISOString()
} = {}) {
  const registered = getMediaAsset(registry, assetId);
  if (!registered) throw new Error("Unknown registered media asset: " + assetId);
  if (!source || source.id !== registered.sourceId) {
    throw new Error("Source must match the registered media asset sourceId");
  }

  const decision = evaluateMediaRightsDecision({
    source,
    asset: {
      id: registered.assetId,
      sourceId: registered.sourceId,
      mediaType: registered.mediaType,
      url: registered.assetUrl,
      sha256: registered.contentSha256,
      rightsEvidence
    },
    operation,
    context,
    now
  });

  // The engine's decision is enriched with the exact registry identity before
  // being linked. The content-addressed ref protects the decision snapshot's
  // integrity; it is not a cryptographic signature of the reviewer.
  const decisionSnapshot = {
    ...decision,
    assetId: registered.assetId,
    mediaType: registered.mediaType
  };
  const decisionRef = "sha256:" + digest(stableJson(decisionSnapshot));
  const linked = appendMediaAssetRightsDecision(registry, {
    assetId: registered.assetId,
    decisionRef,
    rightsState: decision.status,
    decision: decisionSnapshot,
    occurredAt: now
  });

  return {
    registry: linked.registry,
    decision,
    decisionRef,
    asset: getMediaAsset(linked.registry, registered.assetId),
    duplicate: linked.duplicate,
    catalogMutationAllowed: false,
    publicationEligible: false
  };
}
