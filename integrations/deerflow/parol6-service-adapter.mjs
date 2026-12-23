/**
 * Concrete DeerFlow -> PAROL6 service adapter.
 *
 * This composes Roboscopia's existing registry and fixed workflow runner.
 * Durable source authorization, ownership, and queue dispatch are explicit
 * injected boundaries; this module does not pretend an in-memory callback is
 * a durable queue.
 */

const validId = value =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);

function requireMethod(object, method, label) {
  if (!object || typeof object[method] !== "function") {
    throw new TypeError(label + "_REQUIRED");
  }
}

function safePrincipal(principal) {
  return principal && principal.authenticated === true &&
    validId(principal.userId) && validId(principal.threadId);
}

/**
 * @param {{
 *   sourceGate: { assertProcessAllowed(input): Promise<{ok:boolean,sourceId?:string}> },
 *   registry: { create(input): Promise<object>, get(jobId): Promise<object> },
 *   ownership: {
 *     bindIfAbsent(input): Promise<{ok:boolean,owner?:object}>,
 *     assertOwner(input): Promise<{ok:boolean}>
 *   },
 *   dispatcher: {
 *     enqueueIdempotent(input): Promise<{ok:boolean,duplicate?:boolean}>
 *   },
 *   now?: () => number
 * }} dependencies
 */
export function createParol6DeerFlowServices({
  sourceGate, registry, ownership, dispatcher, now = () => Date.now(),
} = {}) {
  requireMethod(sourceGate, "assertProcessAllowed", "PAROL6_SOURCE_GATE");
  requireMethod(registry, "create", "PAROL6_JOB_REGISTRY");
  requireMethod(registry, "get", "PAROL6_JOB_REGISTRY");
  requireMethod(ownership, "bindIfAbsent", "PAROL6_OWNERSHIP_STORE");
  requireMethod(ownership, "assertOwner", "PAROL6_OWNERSHIP_STORE");
  requireMethod(dispatcher, "enqueueIdempotent", "PAROL6_DURABLE_DISPATCHER");
  if (typeof now !== "function") throw new TypeError("PAROL6_CLOCK_REQUIRED");

  async function submit({ jobId, sourceId, idempotencyKey, principal }) {
    if (!validId(jobId) || !validId(sourceId) || !validId(idempotencyKey) ||
        !safePrincipal(principal)) {
      return { ok: false, code: "INVALID_PAROL6_SUBMISSION" };
    }

    // This check is deliberately repeated on every retry. A queued job is
    // never a substitute for current source/PROCESS authorization.
    const authorization = await sourceGate.assertProcessAllowed({
      sourceId, principal: { authenticated: true, userId: principal.userId, threadId: principal.threadId },
    });
    if (!authorization?.ok || authorization.sourceId !== sourceId) {
      return { ok: false, code: "SOURCE_PROCESS_NOT_AUTHORIZED" };
    }

    const createdAt = now();
    if (!Number.isSafeInteger(createdAt) || createdAt < 0) {
      return { ok: false, code: "INVALID_CLOCK" };
    }
    const created = await registry.create({
      jobId, idempotencyKey, workflowId: "parol6-document-v1", sourceId, createdAt,
      principal: { authenticated: true, userId: principal.userId, threadId: principal.threadId },
    });
    if (!created?.ok || !created.job) return created || { ok: false, code: "JOB_CREATE_FAILED" };

    const owner = {
      userId: principal.userId,
      threadId: principal.threadId,
    };
    const bound = await ownership.bindIfAbsent({ jobId: created.job.jobId, owner });
    if (!bound?.ok || bound.owner?.userId !== owner.userId ||
        bound.owner?.threadId !== owner.threadId) {
      return { ok: false, code: "JOB_OWNERSHIP_CONFLICT" };
    }

    // Must be durable and idempotent by idempotencyKey. Calling this on
    // retries closes the create->dispatch crash window without duplicate runs.
    const queued = await dispatcher.enqueueIdempotent({
      jobId: created.job.jobId,
      sourceId,
      idempotencyKey,
      workflowId: "parol6-document-v1",
      principal: { authenticated: true, userId: owner.userId, threadId: owner.threadId },
    });
    if (!queued?.ok) return { ok: false, code: "PAROL6_DISPATCH_PENDING" };

    return {
      ok: true,
      jobId: created.job.jobId,
      status: created.job.status,
      duplicate: created.duplicate === true || queued.duplicate === true,
      publicationPerformed: false,
      catalogMutated: false,
      automaticApproval: false,
      rightsDecisionMade: false,
    };
  }

  async function getStatus({ jobId, principal }) {
    if (!validId(jobId) || !safePrincipal(principal)) {
      return { ok: false, code: "INVALID_PAROL6_STATUS_QUERY" };
    }
    const authorized = await ownership.assertOwner({
      jobId,
      owner: { userId: principal.userId, threadId: principal.threadId },
    });
    if (!authorized?.ok) return { ok: false, code: "JOB_NOT_FOUND" };

    if (typeof dispatcher.getStatus === "function") {
      return dispatcher.getStatus({
        jobId, principal: { authenticated: true, userId: principal.userId, threadId: principal.threadId },
      });
    }
    const result = await registry.get(jobId);
    if (!result?.ok || !result.job) return result || { ok: false, code: "JOB_NOT_FOUND" };
    return {
      ok: true,
      jobId: result.job.jobId,
      status: result.job.status,
      currentStep: result.job.currentStep,
      completedSteps: result.job.completedSteps,
      outcome: result.job.outcome,
    };
  }

  return Object.freeze({ submit, getStatus });
}

/**
 * Queue worker entry point. The queue implementation must deliver only
 * registry-created jobs and provide its own durable retry/lease semantics.
 */
export function createParol6QueueWorker({ registry, runWorkflow } = {}) {
  requireMethod(registry, "get", "PAROL6_JOB_REGISTRY");
  if (typeof runWorkflow !== "function") throw new TypeError("PAROL6_WORKFLOW_RUNNER_REQUIRED");

  return async function handleQueuedParol6Job(message) {
    if (!message || !validId(message.jobId) || !validId(message.sourceId)) {
      return { ok: false, code: "INVALID_PAROL6_QUEUE_MESSAGE" };
    }
    const stored = await registry.get(message.jobId);
    if (!stored?.ok || !stored.job || stored.job.sourceId !== message.sourceId ||
        stored.job.workflowId !== "parol6-document-v1") {
      return { ok: false, code: "PAROL6_JOB_NOT_FOUND_OR_MISMATCHED" };
    }
    if (["completed", "failed", "cancelled"].includes(stored.job.status)) {
      return { ok: true, duplicate: true, status: stored.job.status };
    }
    return runWorkflow({ jobId: message.jobId, sourceId: message.sourceId });
  };
}
