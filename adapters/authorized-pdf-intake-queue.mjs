// Node-side queue consumer for rights-gated PDF intake.
// The durable-store callbacks are injected; this module never assumes a database,
// queue vendor, Cloudflare binding, or network endpoint.
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SOURCE_ID = /^src-\d{4,}$/;
const plain = value => value !== null && typeof value === "object" &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

const ALLOWED_MESSAGE_KEYS = new Set(["schemaVersion", "kind", "jobId", "candidate", "queuedAt"]);
const ALLOWED_CANDIDATE_KEYS = new Set(["url", "sourceId", "robotsAllowed"]);

export function validateAuthorizedPdfIntakeMessage(input) {
  if (!plain(input) || Object.keys(input).some(key => !ALLOWED_MESSAGE_KEYS.has(key)) ||
      input.schemaVersion !== 1 || input.kind !== "authorized_pdf_intake" ||
      !JOB_ID.test(input.jobId || "") || !plain(input.candidate)) return false;
  const candidate = input.candidate;
  if (Object.keys(candidate).some(key => !ALLOWED_CANDIDATE_KEYS.has(key)) ||
      typeof candidate.url !== "string" || candidate.url.length > 2048 ||
      typeof candidate.sourceId !== "string" || !SOURCE_ID.test(candidate.sourceId) ||
      candidate.robotsAllowed !== true) return false;
  try {
    const url = new URL(candidate.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  } catch { return false; }
  return input.queuedAt === undefined ||
    (typeof input.queuedAt === "string" && Number.isFinite(Date.parse(input.queuedAt)));
}

function retryDelay(attempts, baseDelaySeconds, maxDelaySeconds) {
  const safeAttempts = Number.isSafeInteger(attempts) && attempts > 0 ? attempts : 1;
  return Math.min(maxDelaySeconds, baseDelaySeconds * (2 ** Math.min(safeAttempts - 1, 10)));
}

function validClaim(claim) {
  return plain(claim) && claim.ok === true && claim.claimed === true &&
    Number.isSafeInteger(claim.claimVersion) && claim.claimVersion > 0;
}

function compactResult(message, claim, result, now) {
  const report = plain(result.report) ? result.report : {};
  const acquisition = plain(report.acquisition) ? report.acquisition : {};
  const binding = plain(report.binding) ? report.binding : {};
  const status = result.status === "held" ? "held" :
    (result.status === "quarantined" && result.persisted === true) ? "quarantined" :
    (result.status === "bound_for_review" && result.persisted === true) ? "completed" : null;
  if (!status) return null;
  return {
    schemaVersion: 1,
    jobId: message.jobId,
    claimVersion: claim.claimVersion,
    status,
    sourceId: message.candidate.sourceId,
    documentId: typeof report.documentId === "string" ? report.documentId : null,
    modelId: typeof report.modelId === "string" ? report.modelId : null,
    documentSha256: typeof acquisition.sha256 === "string" ? acquisition.sha256 : null,
    candidateCount: Number.isSafeInteger(binding.candidateCount) ? binding.candidateCount : 0,
    reasonCodes: Array.isArray(result.handoff?.reasonCodes)
      ? result.handoff.reasonCodes.filter(code => typeof code === "string").slice(0, 20)
      : [],
    generatedAt: now(),
    publication: false,
    catalogMutation: false,
    factualVerification: false,
  };
}

/**
 * Creates a Node queue consumer with at-least-once delivery semantics.
 *
 * claimJob(jobId) must atomically claim a queued/expired job and return a
 * monotonically increasing claimVersion. commitResult(summary) must atomically
 * persist the terminal job state with that claimVersion (reject stale claims).
 * The executor's persistReport adapter must be idempotent by jobId/document hash.
 */
export function createAuthorizedPdfIntakeQueueHandler({
  execute,
  claimJob,
  commitResult,
  recordFailure,
  now = () => new Date().toISOString(),
  baseRetryDelaySeconds = 30,
  maxRetryDelaySeconds = 900,
} = {}) {
  if (typeof execute !== "function" || typeof claimJob !== "function" ||
      typeof commitResult !== "function" || typeof recordFailure !== "function") {
    throw new TypeError("AUTHORIZED_PDF_INTAKE_QUEUE_DEPENDENCIES_REQUIRED");
  }
  if (!Number.isSafeInteger(baseRetryDelaySeconds) || baseRetryDelaySeconds < 1 ||
      !Number.isSafeInteger(maxRetryDelaySeconds) || maxRetryDelaySeconds < baseRetryDelaySeconds) {
    throw new TypeError("AUTHORIZED_PDF_INTAKE_RETRY_POLICY_INVALID");
  }

  return async function authorizedPdfIntakeQueue(batch) {
    for (const message of batch?.messages || []) {
      const body = message?.body;
      if (!validateAuthorizedPdfIntakeMessage(body)) {
        message.ack();
        continue;
      }

      let claim;
      try {
        claim = await claimJob(body.jobId);
      } catch {
        message.retry({ delaySeconds: baseRetryDelaySeconds });
        continue;
      }
      if (!plain(claim) || claim.ok !== true) {
        message.retry({ delaySeconds: baseRetryDelaySeconds });
        continue;
      }
      if (claim.claimed !== true) {
        if (claim.terminal === true) message.ack();
        else message.retry({
          delaySeconds: Math.min(maxRetryDelaySeconds,
            Math.max(1, Number.isSafeInteger(claim.retryAfterSeconds) ? claim.retryAfterSeconds : baseRetryDelaySeconds)),
        });
        continue;
      }
      if (!validClaim(claim)) {
        message.retry({ delaySeconds: baseRetryDelaySeconds });
        continue;
      }

      try {
        const result = await execute(body.candidate, {
          jobId: body.jobId,
          claimVersion: claim.claimVersion,
          idempotencyKey: body.jobId,
        });
        const summary = compactResult(body, claim, result, now);
        if (!summary) {
          await recordFailure({
            jobId: body.jobId,
            claimVersion: claim.claimVersion,
            errorCode: "PDF_INTAKE_RESULT_NOT_COMMITTABLE",
            generatedAt: now(),
          });
          message.retry({
            delaySeconds: retryDelay(message.attempts, baseRetryDelaySeconds, maxRetryDelaySeconds),
          });
          continue;
        }
        const committed = await commitResult(summary);
        if (committed === true || committed?.ok === true) message.ack();
        else message.retry({
          delaySeconds: retryDelay(message.attempts, baseRetryDelaySeconds, maxRetryDelaySeconds),
        });
      } catch (error) {
        const code = typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{1,79}$/.test(error.code)
          ? error.code : "PDF_INTAKE_EXECUTION_FAILED";
        try {
          await recordFailure({
            jobId: body.jobId,
            claimVersion: claim.claimVersion,
            errorCode: code,
            generatedAt: now(),
          });
        } catch { /* queue retry remains the recovery mechanism */ }
        message.retry({
          delaySeconds: retryDelay(message.attempts, baseRetryDelaySeconds, maxRetryDelaySeconds),
        });
      }
    }
  };
}
