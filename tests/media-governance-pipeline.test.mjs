import test from "node:test";
import assert from "node:assert/strict";
import { createMediaAssetRegistry, registerMediaAsset, validateMediaAssetRegistry } from "../scripts/media-asset-registry.mjs";
import { evaluateAndRecordMediaRights } from "../scripts/media-governance-pipeline.mjs";

const HASH = "a".repeat(64);
const assetInput = {
  sourceId: "src-manufacturer-1",
  sourceDocumentId: "doc-1",
  mediaType: "IMAGE",
  assetUrl: "https://cdn.example.org/robot.jpg",
  contentSha256: HASH,
  discoveredAt: "2026-12-06T12:00:00.000Z"
};
const source = { id: "src-manufacturer-1", reviewStatus: "verified" };
const rightsEvidence = {
  assetId: "replace-me",
  assetSha256: HASH,
  mediaType: "IMAGE",
  assetUrl: assetInput.assetUrl,
  evidenceUrl: "https://manufacturer.example/terms/media",
  evidenceSha256: "b".repeat(64),
  locator: "Media licence, section 4",
  evidenceKind: "official_license",
  reviewedBy: "reviewer-1",
  reviewedAt: "2026-12-06T11:00:00.000Z",
  decisionBasis: "Explicit asset-level permission",
  decisionVerified: true,
  permissions: { DISPLAY: true }
};

function registeredFixture() {
  return registerMediaAsset(createMediaAssetRegistry(), assetInput);
}

test("integrates exact registered asset with rights engine and appends content-addressed decision", () => {
  const registered = registeredFixture();
  const evidence = { ...rightsEvidence, assetId: registered.event.assetId };
  const result = evaluateAndRecordMediaRights({
    registry: registered.registry,
    assetId: registered.event.assetId,
    source,
    rightsEvidence: evidence,
    operation: "DISPLAY",
    now: "2026-12-06T12:05:00.000Z"
  });
  assert.equal(result.decision.status, "APPROVED");
  assert.match(result.decisionRef, /^sha256:[a-f0-9]{64}$/);
  assert.equal(result.asset.rightsState, "APPROVED");
  assert.equal(result.asset.publicationEligible, false);
  assert.equal(result.catalogMutationAllowed, false);
  assert.equal(result.publicationEligible, false);
  assert.equal(validateMediaAssetRegistry(result.registry).length, 0);
});

test("missing rights evidence is quarantined and still audited", () => {
  const registered = registeredFixture();
  const result = evaluateAndRecordMediaRights({
    registry: registered.registry,
    assetId: registered.event.assetId,
    source,
    operation: "DISPLAY",
    now: "2026-12-06T12:05:00.000Z"
  });
  assert.equal(result.decision.status, "QUARANTINED");
  assert.equal(result.asset.rightsState, "QUARANTINED");
  assert.equal(result.asset.publicationEligible, false);
  assert.equal(result.registry.events.length, 2);
});

test("a video embed permission does not authorize download in the integrated pipeline", () => {
  const registered = registerMediaAsset(createMediaAssetRegistry(), {
    ...assetInput,
    mediaType: "VIDEO",
    assetUrl: "https://cdn.example.org/demo.mp4"
  });
  const evidence = {
    ...rightsEvidence,
    assetId: registered.event.assetId,
    mediaType: "VIDEO",
    assetUrl: "https://cdn.example.org/demo.mp4",
    permissions: { EMBED: true }
  };
  const result = evaluateAndRecordMediaRights({
    registry: registered.registry,
    assetId: registered.event.assetId,
    source,
    rightsEvidence: evidence,
    operation: "DOWNLOAD",
    now: "2026-12-06T12:05:00.000Z"
  });
  assert.equal(result.decision.status, "QUARANTINED");
  assert.ok(result.decision.reasonCodes.includes("OPERATION_PERMISSION_UNKNOWN"));
});

test("rejects a source that does not match the registered asset", () => {
  const registered = registeredFixture();
  assert.throws(() => evaluateAndRecordMediaRights({
    registry: registered.registry,
    assetId: registered.event.assetId,
    source: { id: "another-source", reviewStatus: "verified" },
    operation: "DISPLAY"
  }), /sourceId/);
});

test("rejects unknown assets without creating registry events", () => {
  const registered = registeredFixture();
  assert.throws(() => evaluateAndRecordMediaRights({
    registry: registered.registry,
    assetId: "missing",
    source,
    operation: "DISPLAY"
  }), /Unknown registered media asset/);
  assert.equal(registered.registry.events.length, 1);
});
