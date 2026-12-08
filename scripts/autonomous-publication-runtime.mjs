import { createPublicationAuditStore, verifyPublicationAuditLog } from "./publication-audit-store.mjs";
import { mkdir, realpath } from "node:fs/promises";
import path from "node:path";

const isWithin = (root, target) => {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
};

/**
 * Builds durable audit and exception-queue callbacks for the publication controller.
 * Both logs must be outside the public site directory. Each log has one writer process.
 */
export function createFileBackedPublicationRuntime({ auditPath, reviewQueuePath, publicRoot, publish } = {}) {
  if (typeof publish !== "function") throw new TypeError("publish callback is required");
  if (typeof auditPath !== "string" || typeof reviewQueuePath !== "string" ||
      typeof publicRoot !== "string" || !publicRoot.trim() || path.resolve(auditPath) === path.resolve(reviewQueuePath)) {
    throw new TypeError("separate auditPath, reviewQueuePath and publicRoot are required");
  }
  const root = path.resolve(publicRoot);
  const audit = path.resolve(auditPath);
  const review = path.resolve(reviewQueuePath);
  if (isWithin(root, audit) || isWithin(root, review)) {
    throw new TypeError("auditPath and reviewQueuePath must be outside publicRoot");
  }
  const ensurePrivatePaths = async () => {
    await Promise.all([mkdir(path.dirname(audit), { recursive: true }), mkdir(path.dirname(review), { recursive: true })]);
    const [realRoot, realAuditDir, realReviewDir] = await Promise.all([
      realpath(root), realpath(path.dirname(audit)), realpath(path.dirname(review)),
    ]);
    if (isWithin(realRoot, realAuditDir) || isWithin(realRoot, realReviewDir)) {
      throw new Error("PUBLICATION_PRIVATE_PATH_VIOLATION: audit and review logs must remain outside publicRoot");
    }
  };
  const appendAudit = createPublicationAuditStore({ filePath: audit });
  const appendReview = createPublicationAuditStore({ filePath: review });
  const recordAudit = async event => { await ensurePrivatePaths(); return appendAudit(event); };
  return {
    publish,
    recordAudit,
    enqueueQuarantine: async item => {
      await ensurePrivatePaths();
      const result = await appendReview({
        schemaVersion: "1.0.0",
        candidateId: item.candidateId,
        decisionId: item.decisionId,
        decision: item.decision,
        quarantineClass: item.quarantineClass,
        releaseEligible: item.releaseEligible,
        reasonCodes: item.reasonCodes,
        gates: item.gates,
        priority: item.priority,
        generatedAt: item.generatedAt,
        event: "candidate_quarantined",
      });
      return { ...result, queued: true };
    },
    verify: async () => {
      await ensurePrivatePaths();
      const quarantine = await verifyPublicationAuditLog(review);
      return {
        audit: await verifyPublicationAuditLog(audit),
        quarantine,
        reviewQueue: quarantine,
      };
    },
  };
}
