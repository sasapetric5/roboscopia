/**
 * Discovery-to-human-review orchestration for Roboscopia media candidates.
 * Candidates remain unverified; no media bytes are fetched and no rights are granted.
 */
import { buildMediaReviewQueue } from "../adapters/media-review-queue.mjs";

function requiredText(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(field + " must be a non-empty string");
  }
  return value.trim();
}

export function createMediaDiscoveryReviewWorkflow({
  modelId,
  discoveryResults,
  createdAt = new Date().toISOString()
} = {}) {
  requiredText(modelId, "modelId");
  if (!Array.isArray(discoveryResults) || discoveryResults.length === 0) {
    throw new TypeError("discoveryResults must be a non-empty array");
  }

  const candidates = [];
  const providers = [];
  for (const result of discoveryResults) {
    const provider = requiredText(result?.provider, "discoveryResult.provider");
    if (!Array.isArray(result?.candidates)) {
      throw new TypeError("discoveryResult.candidates must be an array");
    }
    providers.push(provider);
    for (const candidate of result.candidates) {
      if (!candidate || candidate.provider !== provider) {
        throw new Error("Candidate provider must match its discovery result provider");
      }
      candidates.push(candidate);
    }
  }

  const queue = buildMediaReviewQueue({ modelId, candidates, createdAt });
  return {
    schemaVersion: "1.0.0",
    modelId,
    createdAt,
    providers: [...new Set(providers)].sort(),
    discoveredCandidateCount: candidates.length,
    reviewRequiredCount: queue.items.length,
    queue,
    publicationEligible: false,
    catalogMutationAllowed: false
  };
}
