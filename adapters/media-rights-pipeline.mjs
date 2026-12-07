import { searchMediaSources } from "./media-discovery.mjs";
import { buildMediaReviewQueue } from "./media-review-queue.mjs";
import { runFileBackedMediaRightsVerification } from "../scripts/media-rights-verification-runtime.mjs";

/**
 * End-to-end discovery -> rights queue -> metadata verification -> private audit.
 * The pipeline never downloads media binaries, changes the robot catalogue,
 * grants rights or publishes assets.
 */
export async function runMediaRightsPipeline({
  query, modelId, auditPath, publicRoot, pageSize = 10,
  fetchImpl = globalThis.fetch, verify, now = new Date().toISOString(),
  maxItems = 100
} = {}) {
  if (typeof query !== "string" || !query.trim()) throw new TypeError("query is required");
  if (typeof modelId !== "string" || !modelId.trim()) throw new TypeError("modelId is required");
  if (typeof auditPath !== "string" || !auditPath.trim() || typeof publicRoot !== "string" || !publicRoot.trim()) {
    throw new TypeError("auditPath and publicRoot are required");
  }
  const discovery = await searchMediaSources({ query, pageSize, fetchImpl });
  const queue = buildMediaReviewQueue({
    modelId,
    candidates: discovery.candidates,
    createdAt: now
  });
  const verification = await runFileBackedMediaRightsVerification({
    queue,
    auditPath,
    publicRoot,
    fetchImpl,
    verify,
    now,
    maxItems
  });
  return {
    schemaVersion: "1.0.0",
    query: discovery.query,
    modelId: queue.modelId,
    discovery: {
      providers: discovery.providers.map(provider => ({
        provider: provider.provider,
        resultCount: provider.resultCount,
        candidateCount: provider.candidates.length
      })),
      candidateCount: discovery.candidates.length
    },
    queue: {
      total: queue.items.length,
      automatedVerification: queue.automatedVerificationItems.length,
      humanExceptionReview: queue.humanReviewItems.length,
      excludedOrDeferred: queue.excludedOrDeferredItems.length
    },
    verification,
    publicationEligible: false,
    catalogMutationAllowed: false,
    mediaBinaryDownloaded: false
  };
}
