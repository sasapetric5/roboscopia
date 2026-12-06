import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { searchMediaSources } from "../adapters/media-discovery.mjs";
import { createMediaDiscoveryReviewWorkflow } from "../scripts/media-discovery-review-workflow.mjs";
import { validateMediaReviewDecision } from "../adapters/media-review-queue.mjs";
import { createMediaAssetRegistry, registerMediaAsset, getMediaAsset, validateMediaAssetRegistry } from "../scripts/media-asset-registry.mjs";
import { evaluateAndRecordMediaRights } from "../scripts/media-governance-pipeline.mjs";

const NOW = "2026-12-06T12:00:00.000Z";
const SOURCE = { id: "openverse", reviewStatus: "verified" };

function fakeFetch() {
  let request = 0;
  return async () => ({
    ok: true,
    status: 200,
    json: async () => (++request === 1
      ? {
          result_count: 1,
          results: [{
            id: "photo-1",
            title: "Industrial robot",
            creator: "Creator One",
            foreign_landing_url: "https://openverse.example/photo-1",
            url: "https://cdn.example/robot.jpg",
            thumbnail: "https://cdn.example/robot-thumb.jpg",
            license: "by",
            license_version: "4.0",
            license_url: "https://creativecommons.org/licenses/by/4.0/",
            attribution: "Creator One"
          }]
        }
      : {
          query: {
            pages: [{
              pageid: 42,
              title: "File:CNC.jpg",
              canonicalurl: "https://commons.wikimedia.org/wiki/File:CNC.jpg",
              imageinfo: [{
                url: "https://upload.wikimedia.org/cnc.jpg",
                thumburl: "https://upload.wikimedia.org/cnc-thumb.jpg",
                extmetadata: {
                  Artist: { value: "Commons Creator" },
                  LicenseShortName: { value: "CC BY-SA 4.0" },
                  LicenseVersion: { value: "4.0" },
                  LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" }
                }
              }]
            }]
          }
        })
  });
}

test("end-to-end: discovery → human review → identified asset → operation-specific rights ledger", async () => {
  // 1. Discover from both providers. Discovery metadata remains untrusted.
  const discovery = await searchMediaSources({
    query: "industrial robot",
    pageSize: 5,
    fetchImpl: fakeFetch()
  });
  assert.equal(discovery.providers.length, 2);
  assert.equal(discovery.candidates.length, 2);
  assert.ok(discovery.candidates.every(item => item.rightsStatus === "review_required"));
  assert.ok(discovery.candidates.every(item => item.rightsEvidence === null));

  // 2. Combine provider results into the human review queue.
  const workflow = createMediaDiscoveryReviewWorkflow({
    modelId: "ur5e",
    discoveryResults: discovery.providers,
    createdAt: NOW
  });
  assert.equal(workflow.discoveredCandidateCount, 2);
  assert.equal(workflow.reviewRequiredCount, 2);
  assert.equal(workflow.publicationEligible, false);
  assert.equal(workflow.catalogMutationAllowed, false);
  const candidate = workflow.queue.items[0];

  // 3. A human review record is not itself Rights Engine evidence and does not
  // mutate the queue or turn a candidate into a registered asset.
  const reviewDecision = {
    candidateId: candidate.id,
    status: "approved",
    note: "Original asset page and licence terms reviewed separately.",
    reviewer: "human-reviewer-1",
    decidedAt: NOW,
    rightsEvidence: {
      reference: candidate.sourceAssetUrl,
      reviewedAt: NOW,
      reviewer: "human-reviewer-1",
      basis: "Reviewed the linked licence and asset page",
      license: candidate.license,
      licenseVersion: candidate.licenseVersion ?? "4.0",
      intendedUse: "commercial contextual display"
    }
  };
  assert.deepEqual(validateMediaReviewDecision(reviewDecision, workflow.queue), []);
  assert.equal(candidate.status, "review_required");
  assert.equal(candidate.rightsEvidence, null);
  assert.equal(workflow.queue.items.length, 2);

  // 4. Simulate bytes supplied by a separately authorized acquisition step.
  // This test computes a hash; production discovery/review does not download.
  const acquiredBytes = Buffer.from("fixture media bytes for a rights-governance integration test");
  const contentSha256 = createHash("sha256").update(acquiredBytes).digest("hex");
  let registry = createMediaAssetRegistry();
  const registered = registerMediaAsset(registry, {
    sourceId: SOURCE.id,
    sourceDocumentId: candidate.id,
    mediaType: "IMAGE",
    assetUrl: candidate.mediaUrl,
    contentSha256,
    discoveredAt: NOW
  });
  registry = registered.registry;
  assert.equal(registered.event.rightsState, "QUARANTINED");
  assert.equal(registered.event.publicationEligible, false);

  // 5. Rights evidence is separately scoped to the exact registered asset.
  const rightsEvidence = {
    assetId: registered.event.assetId,
    assetSha256: contentSha256,
    mediaType: "IMAGE",
    assetUrl: candidate.mediaUrl,
    evidenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    evidenceSha256: "b".repeat(64),
    locator: "Licence deed and source asset page",
    evidenceKind: "reviewed_license",
    reviewedBy: "human-reviewer-1",
    reviewedAt: NOW,
    decisionBasis: "Explicit licence terms reviewed for the intended use",
    decisionVerified: true,
    permissions: { DISPLAY: true },
    attributionRequired: true
  };
  const governed = evaluateAndRecordMediaRights({
    registry,
    assetId: registered.event.assetId,
    source: SOURCE,
    rightsEvidence,
    operation: "DISPLAY",
    context: { attributionProvided: true },
    now: NOW
  });

  assert.equal(governed.decision.status, "RESTRICTED");
  assert.ok(governed.decision.conditions.includes("PRESERVE_ATTRIBUTION"));
  assert.equal(governed.asset.rightsState, "RESTRICTED");
  assert.equal(governed.asset.publicationEligible, false);
  assert.equal(governed.catalogMutationAllowed, false);
  assert.equal(governed.publicationEligible, false);
  assert.equal(validateMediaAssetRegistry(governed.registry).length, 0);
  assert.equal(governed.registry.events.length, 2);

  // 6. A retried identical governance operation must not append a duplicate
  // decision event or rewrite the original audit record.
  const replay = evaluateAndRecordMediaRights({
    registry: governed.registry,
    assetId: registered.event.assetId,
    source: SOURCE,
    rightsEvidence,
    operation: "DISPLAY",
    context: { attributionProvided: true },
    now: NOW
  });
  assert.equal(replay.duplicate, true);
  assert.equal(replay.registry.events.length, governed.registry.events.length);
  assert.equal(replay.asset.decisionHistory.length, 1);
  assert.equal(replay.registry.events[1].eventHash, governed.registry.events[1].eventHash);
});

test("rejects a candidate whose provider identity conflicts with its provider result", () => {
  assert.throws(() => createMediaDiscoveryReviewWorkflow({
    modelId: "ur5e",
    discoveryResults: [{
      provider: "openverse",
      candidates: [{
        id: "spoofed:1",
        provider: "wikimedia_commons",
        title: "Spoofed provider",
        sourceAssetUrl: "https://example.org/item"
      }]
    }],
    createdAt: NOW
  }), /Candidate provider must match/);
});


test("each media asset on the same model page receives an independent rights decision", () => {
  const registry0 = createMediaAssetRegistry();
  const imageHash = "c".repeat(64);
  const videoHash = "d".repeat(64);
  const image = registerMediaAsset(registry0, {
    sourceId: SOURCE.id,
    sourceDocumentId: "model-page:ur5e",
    mediaType: "IMAGE",
    assetUrl: "https://media.example/ur5e-photo.jpg",
    contentSha256: imageHash,
    discoveredAt: NOW
  });
  const video = registerMediaAsset(image.registry, {
    sourceId: SOURCE.id,
    sourceDocumentId: "model-page:ur5e",
    mediaType: "VIDEO",
    assetUrl: "https://media.example/ur5e-demo.mp4",
    contentSha256: videoHash,
    discoveredAt: NOW
  });
  assert.notEqual(image.event.assetId, video.event.assetId);

  const imageEvidence = {
    assetId: image.event.assetId,
    assetSha256: imageHash,
    mediaType: "IMAGE",
    assetUrl: "https://media.example/ur5e-photo.jpg",
    evidenceUrl: "https://license.example/asset-terms",
    evidenceSha256: "e".repeat(64),
    locator: "Asset-specific grant, clause 2",
    evidenceKind: "reviewed_license",
    reviewedBy: "reviewer-1",
    reviewedAt: NOW,
    decisionBasis: "Explicit permission for this exact image",
    decisionVerified: true,
    permissions: { DISPLAY: true }
  };

  const imageDecision = evaluateAndRecordMediaRights({
    registry: video.registry,
    assetId: image.event.assetId,
    source: SOURCE,
    rightsEvidence: imageEvidence,
    operation: "DISPLAY",
    now: NOW
  });
  assert.equal(imageDecision.decision.status, "APPROVED");

  const videoDecision = evaluateAndRecordMediaRights({
    registry: imageDecision.registry,
    assetId: video.event.assetId,
    source: SOURCE,
    rightsEvidence: null,
    operation: "DISPLAY",
    now: NOW
  });
  assert.equal(videoDecision.decision.status, "QUARANTINED");
  assert.equal(videoDecision.decision.reasonCodes[0], "ASSET_RIGHTS_EVIDENCE_MISSING");

  assert.equal(getMediaAsset(videoDecision.registry, image.event.assetId).rightsState, "APPROVED");
  assert.equal(getMediaAsset(videoDecision.registry, video.event.assetId).rightsState, "QUARANTINED");
  assert.equal(getMediaAsset(videoDecision.registry, image.event.assetId).publicationEligible, false);
  assert.equal(getMediaAsset(videoDecision.registry, video.event.assetId).publicationEligible, false);
  assert.equal(validateMediaAssetRegistry(videoDecision.registry).length, 0);
});
