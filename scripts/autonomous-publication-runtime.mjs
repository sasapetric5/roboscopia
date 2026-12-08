import { createPublicationAuditStore, verifyPublicationAuditLog } from "./publication-audit-store.mjs";
import { mkdir, realpath, readFile } from "node:fs/promises";
import { applyOwnerQuarantineDecision, buildOwnerQuarantineReviewControls } from "./quarantine-owner-review.mjs";
import path from "node:path";
import { createCloudflareQuarantineSync } from "./quarantine-cloudflare-client.mjs";

const isWithin = (root, target) => {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
};

/**
 * Builds durable audit and exception-queue callbacks for the publication controller.
 * Both logs must be outside the public site directory. Each log has one writer process.
 */
export function createFileBackedPublicationRuntime({
  auditPath, reviewQueuePath, publicRoot, publish, authorizeOwner, enqueueAutomatedRecheck,
  syncQuarantine = (typeof process !== "undefined" && process.env.ROBO_QUARANTINE_INGEST_SECRET)
    ? createCloudflareQuarantineSync({
      endpoint: process.env.ROBO_QUARANTINE_INGEST_URL || "https://roboscopia.com/_internal/quarantine",
      secret: process.env.ROBO_QUARANTINE_INGEST_SECRET,
    })
    : null,
} = {}) {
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
      let remoteSync = { synced: false, configured: false };
      if (typeof syncQuarantine === "function") {
        try {
          remoteSync = { configured: true, ...(await syncQuarantine(item)) };
        } catch {
          remoteSync = { configured: true, synced: false, error: "REMOTE_QUARANTINE_SYNC_FAILED" };
        }
      }
      return { ...result, queued: true, remoteSync };
    },
    listQuarantineItems: async () => {
      await ensurePrivatePaths();
      const integrity = await verifyPublicationAuditLog(review);
      if (!integrity.valid) throw new Error("QUARANTINE_AUDIT_INTEGRITY_FAILURE");
      const content = await readFile(review, "utf8").catch(error =>
        error.code === "ENOENT" ? "" : Promise.reject(error));
      const entries = content.split("\n").filter(Boolean).map(line => JSON.parse(line));
      const resolved = new Set(entries.filter(item => item.event === "owner_quarantine_decision").map(item => item.decisionId));
      return entries.filter(item => item.event === "candidate_quarantined").map(item => ({
        ...item,
        ownerReview: resolved.has(item.decisionId)
          ? { available: false, resolved: true, actions: [] }
          : buildOwnerQuarantineReviewControls(item),
      }));
    },
    decideQuarantinedCandidate: async ({ candidateId, decisionId, action, owner, note, now } = {}) => {
      await ensurePrivatePaths();
      const integrity = await verifyPublicationAuditLog(review);
      if (!integrity.valid) throw new Error("QUARANTINE_AUDIT_INTEGRITY_FAILURE");
      const content = await readFile(review, "utf8").catch(error =>
        error.code === "ENOENT" ? "" : Promise.reject(error));
      const entries = content.split("\n").filter(Boolean).map(line => JSON.parse(line));
      const original = entries.find(item => item.event === "candidate_quarantined" &&
        item.candidateId === candidateId && item.decisionId === decisionId);
      if (!original) throw new Error("QUARANTINE_ITEM_NOT_FOUND");
      if (entries.some(item => item.event === "owner_quarantine_decision" && item.decisionId === decisionId)) {
        throw new Error("QUARANTINE_ALREADY_RESOLVED");
      }
      return applyOwnerQuarantineDecision({
        quarantineItem: original, action, owner, note, now,
        authorizeOwner, recordAudit: appendReview, enqueueAutomatedRecheck,
      });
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
