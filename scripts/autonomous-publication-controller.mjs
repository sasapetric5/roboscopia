import { evaluatePublicationReadiness } from "./publication-readiness-engine.mjs";

/** Autonomous, fail-closed publication orchestration for one candidate. */
export async function processPublicationCandidate({
  candidateId, gates, publish, recordAudit, enqueueQuarantine,
  now = new Date().toISOString(),
} = {}) {
  if (typeof candidateId !== "string" || !/^[a-z0-9][a-z0-9._-]{0,119}$/i.test(candidateId)) {
    throw new TypeError("candidateId must be a stable non-empty identifier");
  }
  if (typeof publish !== "function" || typeof recordAudit !== "function" ||
      typeof enqueueQuarantine !== "function") {
    throw new TypeError("publish, recordAudit and enqueueQuarantine callbacks are required");
  }
  const readiness = evaluatePublicationReadiness({ pageId: candidateId, gates, now });
  const decision = readiness.decision === "publish" ? "AUTO_PUBLISH"
    : readiness.decision === "needs_verification" ? "QUARANTINED" : "BLOCKED";
  const failedGates = readiness.gates.filter(gate => gate.status === "failed" || gate.status === "quarantine");
  const releaseEligible = failedGates.length === 0 &&
    readiness.gates.find(gate => gate.name === "media_rights")?.status === "passed";
  const audit = {
    schemaVersion: "1.0.0", candidateId, decisionId: readiness.decisionId,
    decision, readiness, humanReviewRequired: false, quarantineRequired: decision !== "AUTO_PUBLISH",
    publicationAttempted: false, publicationSucceeded: false, generatedAt: now,
  };

  // No publication is allowed unless the decision audit is durably recorded.
  await recordAudit({ ...audit, event: "decision" });

  if (decision !== "AUTO_PUBLISH") {
    await enqueueQuarantine({
      candidateId, decisionId: readiness.decisionId, generatedAt: now,
      event: "candidate_quarantined", decision,
      quarantineClass: releaseEligible ? "reviewable" : "restricted",
      releaseEligible,
      reasonCodes: readiness.reasonCodes,
      gates: readiness.gates,
      priority: decision === "BLOCKED" ? "critical" : "normal",
    });
    return { ...audit, queueCreated: true, quarantineCreated: true,
      releaseEligible, publicationActionPerformed: false };
  }

  const result = await publish({ candidateId, decisionId: readiness.decisionId });
  if (!result || result.success !== true) {
    const failed = {
      ...audit, decision: "PUBLICATION_FAILED", publicationAttempted: true,
      publicationSucceeded: false,
      publicationError: typeof result?.reason === "string" ? result.reason.slice(0, 300) : "PUBLISHER_DID_NOT_CONFIRM_SUCCESS",
      publicationActionPerformed: false,
    };
    await recordAudit({ ...failed, event: "publication_failed" });
    return failed;
  }

  const completed = {
    ...audit, publicationAttempted: true, publicationSucceeded: true,
    publicationActionPerformed: true,
    publishedAt: typeof result.publishedAt === "string" && Number.isFinite(Date.parse(result.publishedAt))
      ? result.publishedAt : now,
    publicationReference: typeof result.reference === "string" ? result.reference.slice(0, 300) : null,
  };
  await recordAudit({ ...completed, event: "published" });
  return completed;
}
