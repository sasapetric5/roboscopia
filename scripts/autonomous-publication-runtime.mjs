import { createPublicationAuditStore, verifyPublicationAuditLog } from "./publication-audit-store.mjs";

/**
 * Builds durable audit and exception-queue callbacks for the publication controller.
 * Both logs must be outside the public site directory. Each log has one writer process.
 */
export function createFileBackedPublicationRuntime({ auditPath, reviewQueuePath, publish } = {}) {
  if (typeof publish !== "function") throw new TypeError("publish callback is required");
  if (typeof auditPath !== "string" || typeof reviewQueuePath !== "string" || auditPath === reviewQueuePath) {
    throw new TypeError("separate auditPath and reviewQueuePath are required");
  }
  const recordAudit = createPublicationAuditStore({ filePath: auditPath });
  const recordReview = createPublicationAuditStore({ filePath: reviewQueuePath });
  return {
    publish,
    recordAudit,
    enqueueHumanReview: async item => {
      const result = await recordReview({
        schemaVersion: "1.0.0",
        candidateId: item.candidateId,
        decisionId: item.decisionId,
        decision: item.decision,
        reasonCodes: item.reasonCodes,
        gates: item.gates,
        priority: item.priority,
        generatedAt: item.generatedAt,
        event: "review_enqueued",
      });
      return { ...result, queued: true };
    },
    verify: async () => ({
      audit: await verifyPublicationAuditLog(auditPath),
      reviewQueue: await verifyPublicationAuditLog(reviewQueuePath),
    }),
  };
}
