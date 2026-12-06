import test from "node:test";
import assert from "node:assert/strict";
import { createMediaDiscoveryReviewWorkflow } from "../scripts/media-discovery-review-workflow.mjs";

const discoveredAt = "2026-12-06T12:00:00.000Z";
const openverse = {
  provider: "openverse",
  candidates: [{
    id: "openverse:img-1",
    provider: "openverse",
    mediaType: "IMAGE",
    title: "Industrial robot arm",
    sourceAssetUrl: "https://openverse.example/asset/1",
    mediaUrl: "https://cdn.example/robot.jpg",
    previewUrl: "https://cdn.example/robot-thumb.jpg",
    license: "cc-by",
    licenseVersion: "4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    attribution: "Example creator",
    rightsStatus: "review_required",
    rightsEvidence: null,
    publicationEligible: false
  }]
};
const commons = {
  provider: "wikimedia_commons",
  candidates: [{
    id: "wikimedia:22",
    provider: "wikimedia_commons",
    mediaType: "IMAGE",
    title: "CNC machine",
    sourceAssetUrl: "https://commons.wikimedia.org/wiki/File:CNC.jpg",
    mediaUrl: "https://upload.wikimedia.org/cnc.jpg",
    license: "CC BY-SA",
    rightsStatus: "review_required",
    rightsEvidence: null,
    publicationEligible: false
  }]
};

test("combines discovery provider results into a model-scoped human review queue", () => {
  const result = createMediaDiscoveryReviewWorkflow({
    modelId: "robot-model-1",
    discoveryResults: [openverse, commons],
    createdAt: discoveredAt
  });
  assert.equal(result.discoveredCandidateCount, 2);
  assert.equal(result.reviewRequiredCount, 2);
  assert.deepEqual(result.providers, ["openverse", "wikimedia_commons"]);
  assert.equal(result.queue.modelId, "robot-model-1");
  assert.ok(result.queue.items.every(item => item.status === "review_required"));
  assert.ok(result.queue.items.every(item => item.mediaType === "IMAGE"));
  assert.ok(result.queue.items.every(item => item.rightsEvidence === null));
  assert.ok(result.queue.items.every(item => item.publicationEligible === false));
  assert.equal(result.publicationEligible, false);
  assert.equal(result.catalogMutationAllowed, false);
});

test("rejects missing provider result arrays rather than silently dropping candidates", () => {
  assert.throws(() => createMediaDiscoveryReviewWorkflow({
    modelId: "robot-model-1",
    discoveryResults: [{ provider: "openverse" }]
  }), /candidates must be an array/);
});

test("preserves duplicate candidate detection from the review queue", () => {
  assert.throws(() => createMediaDiscoveryReviewWorkflow({
    modelId: "robot-model-1",
    discoveryResults: [{
      provider: "openverse",
      candidates: [
        openverse.candidates[0],
        { ...openverse.candidates[0], title: "Duplicate identifier from same provider" }
      ]
    }]
  }), /Duplicate media candidate id/);
});

test("rejects an empty provider result set", () => {
  assert.throws(() => createMediaDiscoveryReviewWorkflow({
    modelId: "robot-model-1",
    discoveryResults: []
  }), /non-empty array/);
});
