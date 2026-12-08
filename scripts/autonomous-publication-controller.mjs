import { evaluatePublicationReadiness } from "./publication-readiness-engine.mjs";

/** Autonomous, fail-closed publication orchestration for one candidate. */
export async function processPublicationCandidate({
  candidateId, gates, record, candidate, sourceVerificationReport,
  rightsDecisions, mediaOperationDecisions, expectedCatalogSha256,
  publish, recordAudit, enqueueQuarantine,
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
  // Legal eligibility is independent from factual/quality blockers. A passed
  // rights gate permits owner exception review; it never waives other gates.
  const publicationRightsPassed =
    readiness.gates.find(gate => gate.name === "publication_rights")?.status === "passed";
  const mediaRightsPassed =
    readiness.gates.find(gate => gate.name === "media_rights")?.status === "passed";
  const legallyClearedForOwnerReview = publicationRightsPassed && mediaRightsPassed;
  const nonRightsBlockers = readiness.gates.filter(gate =>
    !["publication_rights", "media_rights"].includes(gate.name) && gate.status !== "passed");
  const releaseEligible = legallyClearedForOwnerReview === true;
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
      ownerReview: releaseEligible ? {
        available: true,
        required: false,
        actions: ["request_automated_recheck", "keep_quarantined", "reject_candidate"],
        publicationApproval: false,
        legalGate: "publication_rights",
        mediaRightsGate: "media_rights",
        blockerCount: nonRightsBlockers.length,
      } : {
        available: false,
        required: false,
        reason: "PUBLICATION_OR_MEDIA_RIGHTS_NOT_CLEARED",
        actions: [],
      },
      reasonCodes: readiness.reasonCodes,
      gates: readiness.gates,
      priority: decision === "BLOCKED" ? "critical" : "normal",
    });
    return { ...audit, queueCreated: true, quarantineCreated: true,
      releaseEligible, publicationActionPerformed: false };
  }

  let result;
  try {
    result = await publish({
      candidateId,
      decisionId: readiness.decisionId,
      readiness,
      ...(record !== undefined ? { record } : {}),
      ...(candidate !== undefined ? { candidate } : {}),
      ...(sourceVerificationReport !== undefined ? { sourceVerificationReport } : {}),
      ...(rightsDecisions !== undefined ? { rightsDecisions } : {}),
      ...(mediaOperationDecisions !== undefined ? { mediaOperationDecisions } : {}),
      ...(expectedCatalogSha256 !== undefined ? { expectedCatalogSha256 } : {}),
    });
  } catch (error) {
    result = {
      success: false,
      publicationAttempted: true,
      quarantineRequired: true,
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  if (!result || result.success !== true) {
    const reason = typeof result?.reason === "string" ? result.reason.slice(0, 300) : "PUBLISHER_DID_NOT_CONFIRM_SUCCESS";
    const quarantineRequired = result?.quarantineRequired === true;
    const publicationAttempted = result?.publicationAttempted !== false;
    const failed = {
      ...audit,
      decision: quarantineRequired && !publicationAttempted ? "QUARANTINED" : "PUBLICATION_FAILED",
      quarantineRequired,
      publicationAttempted,
      publicationSucceeded: false,
      publicationError: reason,
      ...(Array.isArray(result?.missingFields) ? { missingFields: result.missingFields } : {}),
      publicationActionPerformed: false,
    };
    await recordAudit({ ...failed, event: "publication_failed" });
    if (quarantineRequired) {
      const reasonCodes = Array.isArray(result?.reasonCodes) && result.reasonCodes.length > 0
        ? result.reasonCodes
        : readiness.reasonCodes;
      await enqueueQuarantine({
        candidateId,
        decisionId: readiness.decisionId,
        generatedAt: now,
        event: "candidate_quarantined",
        decision: "QUARANTINED",
        quarantineClass: legallyClearedForOwnerReview ? "reviewable" : "restricted",
        releaseEligible: legallyClearedForOwnerReview === true,
        ownerReview: legallyClearedForOwnerReview ? {
          available: true, required: false,
          actions: ["request_automated_recheck", "keep_quarantined", "reject_candidate"],
          publicationApproval: false, legalGate: "publication_rights", mediaRightsGate: "media_rights",
        } : { available: false, required: false, reason: "PUBLICATION_RIGHTS_NOT_CLEARED", actions: [] },
        reasonCodes,
        gates: readiness.gates,
        priority: "normal",
        ...(Array.isArray(result?.missingFields) ? { missingFields: result.missingFields } : {}),
        details: reason,
      });
      return { ...failed, queueCreated: true, quarantineCreated: true };
    }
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
  return {
    ...completed,
    ...(result.idempotent !== undefined ? { publicationIdempotent: Boolean(result.idempotent) } : {}),
    ...(typeof result.action === "string" ? { publicationAction: result.action } : {}),
    ...(typeof result.catalogSha256 === "string" ? { catalogSha256: result.catalogSha256 } : {}),
  };
}
