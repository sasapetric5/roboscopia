import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createMediaAssetRegistry,
  registerMediaAsset,
  appendMediaAssetRightsDecision,
  getMediaAsset,
  validateMediaAssetRegistry
} from "../scripts/media-asset-registry.mjs";

const hashA = "a".repeat(64);
const hashB = "b".repeat(64);
const base = {
  sourceId: "manufacturer:example",
  sourceDocumentId: "doc:catalog-2026",
  mediaType: "IMAGE",
  assetUrl: "https://cdn.example.org/robot.jpg",
  contentSha256: hashA,
  discoveredAt: "2026-12-06T12:00:00.000Z"
};

test("registers a distinct asset with exact identity and fail-closed defaults", () => {
  const result = registerMediaAsset(createMediaAssetRegistry(), base);
  assert.equal(result.duplicate, false);
  assert.match(result.event.assetId, /^media_[a-f0-9]{32}$/);
  assert.equal(result.event.rightsState, "QUARANTINED");
  assert.equal(result.event.publicationEligible, false);
  assert.equal(validateMediaAssetRegistry(result.registry).length, 0);
});

test("registration is idempotent for the same source, type, URL and content hash", () => {
  const first = registerMediaAsset(createMediaAssetRegistry(), base);
  const second = registerMediaAsset(first.registry, { ...base, discoveredAt: "2026-12-06T13:00:00.000Z" });
  assert.equal(second.duplicate, true);
  assert.equal(second.event.assetId, first.event.assetId);
  assert.equal(second.registry.events.length, 1);
});

test("same page can register separate image and video assets", () => {
  let registry = createMediaAssetRegistry();
  const image = registerMediaAsset(registry, base);
  registry = image.registry;
  const video = registerMediaAsset(registry, {
    ...base, mediaType: "VIDEO", assetUrl: "https://cdn.example.org/demo.mp4", contentSha256: hashB
  });
  assert.notEqual(image.event.assetId, video.event.assetId);
  assert.equal(video.registry.events.length, 2);
});

test("rejects missing hashes, invalid media types and non-HTTPS asset URLs", () => {
  const registry = createMediaAssetRegistry();
  assert.throws(() => registerMediaAsset(registry, { ...base, contentSha256: "" }), /contentSha256/);
  assert.throws(() => registerMediaAsset(registry, { ...base, mediaType: "AUDIO" }), /mediaType/);
  assert.throws(() => registerMediaAsset(registry, { ...base, assetUrl: "http://example.org/a.jpg" }), /HTTPS/);
});

test("records rights decisions as new events and preserves decision history", () => {
  const registered = registerMediaAsset(createMediaAssetRegistry(), base);
  const linked = appendMediaAssetRightsDecision(registered.registry, {
    assetId: registered.event.assetId,
    decisionRef: "rights-decision:001",
    rightsState: "RESTRICTED",
    occurredAt: "2026-12-06T12:10:00.000Z",
    decision: {
      assetId: registered.event.assetId,
      mediaType: "IMAGE",
      status: "RESTRICTED",
      policyVersion: "1.0.0",
      reasonCodes: ["PRESERVE_ATTRIBUTION"],
      evidence: { reviewedBy: "reviewer-42", reviewedAt: "2026-12-06T12:05:00.000Z" },
      catalogMutationAllowed: false
    }
  });
  const snapshot = getMediaAsset(linked.registry, registered.event.assetId);
  assert.equal(snapshot.rightsState, "RESTRICTED");
  assert.equal(snapshot.rightsDecisionRef, "rights-decision:001");
  assert.equal(snapshot.decisionHistory.length, 1);
  assert.equal(linked.event.reviewedBy, "reviewer-42");
  assert.equal(linked.event.reviewedAt, "2026-12-06T12:05:00.000Z");
  assert.equal(snapshot.decisionHistory[0].reviewedBy, "reviewer-42");
  assert.equal(snapshot.decisionHistory[0].reviewedAt, "2026-12-06T12:05:00.000Z");
  assert.equal(snapshot.decisionHistory[0].previousDecisionRef, null);

  const second = appendMediaAssetRightsDecision(linked.registry, {
    assetId: registered.event.assetId,
    decisionRef: "rights-decision:002",
    rightsState: "APPROVED",
    occurredAt: "2026-12-06T12:20:00.000Z",
    decision: {
      assetId: registered.event.assetId,
      mediaType: "IMAGE",
      status: "APPROVED",
      policyVersion: "1.0.0",
      reasonCodes: [],
      evidence: { reviewedBy: "reviewer-77", reviewedAt: "2026-12-06T12:15:00.000Z" },
      catalogMutationAllowed: false
    }
  });
  const updated = getMediaAsset(second.registry, registered.event.assetId);
  assert.equal(updated.decisionHistory.length, 2);
  assert.equal(updated.decisionHistory[1].previousDecisionRef, "rights-decision:001");
  assert.equal(updated.decisionHistory[1].reviewedBy, "reviewer-77");
  assert.equal(updated.decisionHistory[0].decisionRef, "rights-decision:001");
  assert.equal(updated.publicationEligible, false);
  assert.equal(validateMediaAssetRegistry(second.registry).length, 0);
});

test("cannot link a decision to another asset, media type or mutable catalog decision", () => {
  const registered = registerMediaAsset(createMediaAssetRegistry(), base);
  const common = {
    assetId: registered.event.assetId,
    decisionRef: "rights-decision:bad",
    rightsState: "APPROVED",
    decision: {
      assetId: "media_other",
      mediaType: "VIDEO",
      status: "APPROVED",
      policyVersion: "1.0.0",
      catalogMutationAllowed: false
    }
  };
  assert.throws(() => appendMediaAssetRightsDecision(registered.registry, common), /exact registered asset/);
  assert.throws(() => appendMediaAssetRightsDecision(registered.registry, {
    ...common, decision: { ...common.decision, assetId: registered.event.assetId, mediaType: "IMAGE", catalogMutationAllowed: true }
  }), /forbid catalog mutation/);
});

test("replaying the same decision reference is idempotent and conflicting reuse is rejected", () => {
  const registered = registerMediaAsset(createMediaAssetRegistry(), base);
  const input = {
    assetId: registered.event.assetId,
    decisionRef: "rights-decision:retry-safe",
    rightsState: "RESTRICTED",
    occurredAt: "2026-12-06T12:10:00.000Z",
    decision: {
      assetId: registered.event.assetId, mediaType: "IMAGE", status: "RESTRICTED",
      policyVersion: "1.0.0", reasonCodes: ["PRESERVE_ATTRIBUTION"],
      evidence: { reviewedBy: "reviewer-retry", reviewedAt: "2026-12-06T12:05:00.000Z" },
      catalogMutationAllowed: false
    }
  };
  const first = appendMediaAssetRightsDecision(registered.registry, input);
  const replay = appendMediaAssetRightsDecision(first.registry, input);
  assert.equal(replay.duplicate, true);
  assert.equal(replay.registry.events.length, first.registry.events.length);
  assert.equal(replay.event.eventHash, first.event.eventHash);
  assert.throws(() => appendMediaAssetRightsDecision(first.registry, {
    ...input,
    decision: { ...input.decision, reasonCodes: ["DIFFERENT_BASIS"] }
  }), /different decision snapshot/);
  assert.throws(() => appendMediaAssetRightsDecision(first.registry, {
    ...input,
    decision: { ...input.decision, conditions: ["NEW_CONDITION"] }
  }), /different decision snapshot/);
  assert.throws(() => appendMediaAssetRightsDecision(first.registry, {
    ...input,
    decision: { ...input.decision, permissions: { DISPLAY: true, DOWNLOAD: true } }
  }), /different decision snapshot/);
  assert.throws(() => appendMediaAssetRightsDecision(first.registry, {
    ...input,
    decision: { ...input.decision, evidence: {
      ...input.decision.evidence, evidenceUrl: "https://attacker.example/license"
    } }
  }), /different decision snapshot/);
});

test("recovery after a lost response replays the persisted decision without a duplicate event", () => {
  const registered = registerMediaAsset(createMediaAssetRegistry(), base);
  const input = {
    assetId: registered.event.assetId,
    decisionRef: "rights-decision:recovery",
    rightsState: "RESTRICTED",
    occurredAt: "2026-12-06T12:10:00.000Z",
    decision: {
      assetId: registered.event.assetId, mediaType: "IMAGE", status: "RESTRICTED",
      policyVersion: "1.0.0", reasonCodes: ["PRESERVE_ATTRIBUTION"],
      conditions: ["PRESERVE_ATTRIBUTION"],
      evidence: { reviewedBy: "recovery-reviewer", reviewedAt: "2026-12-06T12:05:00.000Z" },
      catalogMutationAllowed: false
    }
  };
  const committed = appendMediaAssetRightsDecision(registered.registry, input);
  // Simulate a worker restart: only the persisted registry survives; the
  // caller has lost the response and retries the same immutable decision.
  const recoveredRegistry = structuredClone(committed.registry);
  const recovered = appendMediaAssetRightsDecision(recoveredRegistry, input);
  assert.equal(recovered.duplicate, true);
  assert.equal(recovered.registry.events.length, 2);
  assert.equal(recovered.event.eventHash, committed.event.eventHash);
  assert.equal(validateMediaAssetRegistry(recovered.registry).length, 0);
});

test("detects altered event history and does not allow silent edits", () => {
  const registered = registerMediaAsset(createMediaAssetRegistry(), base);
  const altered = structuredClone(registered.registry);
  altered.events[0].assetUrl = "https://attacker.example/changed.jpg";
  assert.ok(validateMediaAssetRegistry(altered).some(error => error.includes("Event hash mismatch")));
  assert.throws(() => registerMediaAsset(altered, { ...base, contentSha256: "c".repeat(64) }), /integrity failure/);
});

test("detects a broken decision chain even when event hashes are recomputed", () => {
  const registered = registerMediaAsset(createMediaAssetRegistry(), base);
  const first = appendMediaAssetRightsDecision(registered.registry, {
    assetId: registered.event.assetId,
    decisionRef: "rights-decision:chain-001",
    rightsState: "RESTRICTED",
    decision: {
      assetId: registered.event.assetId, mediaType: "IMAGE", status: "RESTRICTED",
      policyVersion: "1.0.0", reasonCodes: [],
      evidence: { reviewedBy: "reviewer-a", reviewedAt: "2026-12-06T12:05:00.000Z" },
      catalogMutationAllowed: false
    }
  });
  const second = appendMediaAssetRightsDecision(first.registry, {
    assetId: registered.event.assetId,
    decisionRef: "rights-decision:chain-002",
    rightsState: "APPROVED",
    decision: {
      assetId: registered.event.assetId, mediaType: "IMAGE", status: "APPROVED",
      policyVersion: "1.0.0", reasonCodes: [],
      evidence: { reviewedBy: "reviewer-b", reviewedAt: "2026-12-06T12:15:00.000Z" },
      catalogMutationAllowed: false
    }
  });
  const altered = structuredClone(second.registry);
  altered.events[2].previousDecisionRef = "rights-decision:forged";
  let previousHash = null;
  for (const event of altered.events) {
    event.previousEventHash = previousHash;
    const { eventHash, ...hashable } = event;
    const recalculated = createHash("sha256").update(JSON.stringify(hashable)).digest("hex");
    event.eventHash = recalculated;
    previousHash = recalculated;
  }
  assert.ok(validateMediaAssetRegistry(altered).some(error => error.includes("Previous decision reference mismatch")));
  assert.throws(() => appendMediaAssetRightsDecision(altered, {
    assetId: registered.event.assetId,
    decisionRef: "rights-decision:chain-003",
    rightsState: "QUARANTINED",
    decision: {
      assetId: registered.event.assetId, mediaType: "IMAGE", status: "QUARANTINED",
      policyVersion: "1.0.0", reasonCodes: [], catalogMutationAllowed: false
    }
  }), /integrity failure/);
});

test("reviewed decisions require reviewer identity and a valid review timestamp", () => {
  const registered = registerMediaAsset(createMediaAssetRegistry(), base);
  const linked = appendMediaAssetRightsDecision(registered.registry, {
    assetId: registered.event.assetId,
    decisionRef: "rights-decision:missing-reviewer",
    rightsState: "APPROVED",
    decision: {
      assetId: registered.event.assetId, mediaType: "IMAGE", status: "APPROVED",
      policyVersion: "1.0.0", reasonCodes: [], catalogMutationAllowed: false
    }
  });
  assert.ok(validateMediaAssetRegistry(linked.registry).some(error => error.includes("reviewer identity and timestamp")));
});

test("detects forged asset identity and backdated events after hashes are recomputed", () => {
  const registered = registerMediaAsset(createMediaAssetRegistry(), base);
  const linked = appendMediaAssetRightsDecision(registered.registry, {
    assetId: registered.event.assetId,
    decisionRef: "rights-decision:chronology",
    rightsState: "RESTRICTED",
    occurredAt: "2026-12-06T12:10:00.000Z",
    decision: {
      assetId: registered.event.assetId, mediaType: "IMAGE", status: "RESTRICTED",
      policyVersion: "1.0.0", reasonCodes: [],
      evidence: { reviewedBy: "reviewer-time", reviewedAt: "2026-12-06T12:05:00.000Z" },
      catalogMutationAllowed: false
    }
  });

  const recomputeHashes = registry => {
    let previousHash = null;
    for (const event of registry.events) {
      event.previousEventHash = previousHash;
      const { eventHash, ...hashable } = event;
      const recalculated = createHash("sha256").update(JSON.stringify(hashable)).digest("hex");
      event.eventHash = recalculated;
      previousHash = recalculated;
    }
  };

  const forgedIdentity = structuredClone(registered.registry);
  forgedIdentity.events[0].assetId = "media_" + "f".repeat(32);
  recomputeHashes(forgedIdentity);
  assert.ok(validateMediaAssetRegistry(forgedIdentity).some(error => error.includes("Invalid asset identity")));

  const backdated = structuredClone(linked.registry);
  backdated.events[1].occurredAt = "2026-12-06T11:59:00.000Z";
  recomputeHashes(backdated);
  assert.ok(validateMediaAssetRegistry(backdated).some(error => error.includes("timestamp order violation")));
});

test("append operations reject duplicate event IDs and backdated ledger events", () => {
  const registered = registerMediaAsset(createMediaAssetRegistry(), base);
  assert.throws(() => registerMediaAsset(registered.registry, {
    ...base, assetUrl: "https://cdn.example.org/older.jpg",
    contentSha256: hashB, discoveredAt: "2026-12-06T11:59:00.000Z"
  }), /cannot precede the previous ledger event/);
  assert.throws(() => appendMediaAssetRightsDecision(registered.registry, {
    assetId: registered.event.assetId,
    decisionRef: "rights-decision:backdated",
    rightsState: "QUARANTINED",
    occurredAt: "2026-12-06T11:59:00.000Z",
    decision: {
      assetId: registered.event.assetId, mediaType: "IMAGE", status: "QUARANTINED",
      policyVersion: "1.0.0", reasonCodes: [], catalogMutationAllowed: false
    }
  }), /cannot precede the previous ledger event/);
});

test("unknown asset lookup returns null", () => {
  assert.equal(getMediaAsset(createMediaAssetRegistry(), "missing"), null);
});
