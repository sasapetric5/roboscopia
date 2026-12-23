// PAROL6 producer/consumer adapter for the existing ROBO_SPIDER_QUEUE.
// The caller must supply a trusted source gate; no agent payload can grant PROCESS.
const WORKFLOW_ID = "parol6-document-v1";
const STEPS = Object.freeze(["research", "extraction", "evidence", "rights", "review"]);
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const STEP_TIMEOUT_MS = 30_000;
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function ledger(env, jobId) {
  const ns = env?.ROBO_SPIDER_LEDGER;
  if (!ns || typeof ns.idFromName !== "function" || typeof ns.get !== "function") {
    throw new Error("ROBO_SPIDER_LEDGER_UNAVAILABLE");
  }
  return ns.get(ns.idFromName("job:" + jobId));
}

async function call(stub, path, input) {
  const response = await stub.fetch("https://roboscopia-ledger.internal" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
  let data;
  try { data = await response.json(); } catch { throw new Error("PAROL6_LEDGER_INVALID_RESPONSE"); }
  if (!response.ok || data?.ok !== true) throw Object.assign(new Error(data?.code || "PAROL6_LEDGER_REQUEST_FAILED"), { status: response.status });
  return data;
}

function validArtifactRef(artifact, jobId, step) {
  return plain(artifact) && Object.keys(artifact).length === 4 &&
    Object.keys(artifact).every(key => ["key", "sha256", "contentType", "byteSize"].includes(key)) &&
    /^[a-f0-9]{64}$/.test(artifact.sha256 || "") &&
    artifact.key === "parol6/" + jobId + "/" + step + "/" + artifact.sha256 + ".json" &&
    artifact.contentType === "application/json" &&
    Number.isSafeInteger(artifact.byteSize) && artifact.byteSize >= 2 && artifact.byteSize <= 1_048_576;
}

function validResult(value, jobId, step) {
  return plain(value) && ["passed", "needs_verification", "quarantine", "failed"].includes(value.status) &&
    (value.summary === undefined || (typeof value.summary === "string" && value.summary.length <= 500)) &&
    (value.evidenceRefs === undefined || (Array.isArray(value.evidenceRefs) &&
      value.evidenceRefs.length <= 30 && value.evidenceRefs.every(ref => typeof ref === "string" && ref.length <= 200))) &&
    (value.reasonCode === undefined || (typeof value.reasonCode === "string" && /^[A-Z0-9_]{2,80}$/.test(value.reasonCode))) &&
    (value.artifactRef === undefined || validArtifactRef(value.artifactRef, jobId, step)) &&
    Object.keys(value).every(key => ["status", "summary", "evidenceRefs", "reasonCode", "artifactRef"].includes(key));
}

/**
 * Idempotent queue producer. Repeated submissions must use the same jobId and
 * idempotencyKey. Queue redelivery is expected; the Durable Object lease fences it.
 */
export async function enqueueParol6Workflow(env, {
  jobId, sourceId, idempotencyKey, principal, sourceGate, now = () => Date.now(),
} = {}) {
  if (!ID.test(jobId || "") || !ID.test(sourceId || "") || !ID.test(idempotencyKey || "") ||
      !principal || principal.authenticated !== true || !ID.test(principal.userId || "") ||
      !ID.test(principal.threadId || "") || typeof sourceGate?.assertProcessAllowed !== "function" ||
      typeof now !== "function" || typeof env?.ROBO_SPIDER_QUEUE?.send !== "function") {
    return { ok: false, code: "INVALID_PAROL6_QUEUE_SUBMISSION" };
  }
  let authorization;
  try {
    authorization = await sourceGate.assertProcessAllowed({
      sourceId, principal: { authenticated: true, userId: principal.userId, threadId: principal.threadId },
    });
  } catch { return { ok: false, code: "SOURCE_PROCESS_GATE_UNAVAILABLE" }; }
  if (authorization?.ok !== true || authorization.sourceId !== sourceId) {
    return { ok: false, code: "SOURCE_PROCESS_NOT_AUTHORIZED" };
  }
  const timestamp = now();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) return { ok: false, code: "INVALID_CLOCK" };
  try {
    const namespace = env.ROBO_SPIDER_LEDGER;
    const index = namespace.get(namespace.idFromName("parol6-idempotency-index"));
    const reservation = await call(index, "/job/parol6-idempotency-reserve", {
      jobId, sourceId, workflowId: WORKFLOW_ID, idempotencyKey,
      userId: principal.userId, threadId: principal.threadId, now: timestamp,
    });
    const stub = ledger(env, jobId);
    const created = await call(stub, "/job/parol6-create", {
      jobId, sourceId, workflowId: WORKFLOW_ID, idempotencyKey,
      userId: principal.userId, threadId: principal.threadId, now: timestamp,
    });
    await env.ROBO_SPIDER_QUEUE.send({
      schemaVersion: 1, kind: "parol6_workflow", jobId, sourceId,
      workflowId: WORKFLOW_ID, idempotencyKey, queuedAt: timestamp,
    });
    return { ok: true, jobId, status: created.state.status,
      duplicate: reservation.duplicate === true || created.duplicate === true,
      publicationPerformed: false, catalogMutated: false, automaticApproval: false };
  } catch (error) {
    const code = error?.message || "PAROL6_DISPATCH_PENDING";
    const conflict = error?.status === 409;
    return { ok: false, code, retryable: !conflict };
  }
}

function validMessage(body) {
  return plain(body) && body.schemaVersion === 1 && body.kind === "parol6_workflow" &&
    body.workflowId === WORKFLOW_ID && ID.test(body.jobId || "") && ID.test(body.sourceId || "") &&
    ID.test(body.idempotencyKey || "") && Number.isSafeInteger(body.queuedAt) && body.queuedAt >= 0 &&
    Object.keys(body).every(key => ["schemaVersion", "kind", "jobId", "sourceId", "workflowId", "idempotencyKey", "queuedAt"].includes(key));
}

async function withTimeout(run, ms) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(() => run(controller.signal)),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort("PAROL6_STEP_TIMEOUT");
          reject(new Error("PAROL6_STEP_TIMEOUT"));
        }, ms);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

function retry(message, delaySeconds = 30) {
  message.retry({ delaySeconds: Math.max(1, Math.min(900, delaySeconds)) });
}

/**
 * Queue worker. Handlers are a fixed trusted map supplied by the Worker module;
 * no message field selects code or a module. A stage result is checkpointed
 * before the next stage begins. Missing handlers fail closed and retry.
 */

/** Adapter matching parol6-service-adapter.mjs dispatcher contract. */
export function createParol6CloudflareDispatcher({ env, sourceGate, now = () => Date.now() } = {}) {
  if (!env || typeof sourceGate?.assertProcessAllowed !== "function" || typeof now !== "function") {
    throw new TypeError("PAROL6_CLOUDFLARE_DISPATCHER_DEPENDENCIES_REQUIRED");
  }
  return Object.freeze({
    async enqueueIdempotent(input) {
      if (!plain(input) || input.workflowId !== WORKFLOW_ID) return { ok: false, code: "INVALID_PAROL6_DISPATCH" };
      const result = await enqueueParol6Workflow(env, {
        jobId: input.jobId, sourceId: input.sourceId, idempotencyKey: input.idempotencyKey,
        principal: input.principal, sourceGate, now,
      });
      return result.ok ? { ok: true, duplicate: result.duplicate === true, status: result.status }
        : { ok: false, code: result.code };
    },
    async getStatus({ jobId, principal }) {
      if (!ID.test(jobId || "") || !principal || principal.authenticated !== true ||
          !ID.test(principal.userId || "") || !ID.test(principal.threadId || "")) {
        return { ok: false, code: "INVALID_PAROL6_STATUS_QUERY" };
      }
      try {
        const result = await call(ledger(env, jobId), "/job/parol6-get", {
          jobId, userId: principal.userId, threadId: principal.threadId,
        });
        const state = result.state;
        return {
          ok: true, jobId: state.jobId, status: state.status,
          currentStep: state.currentStep, completedSteps: state.completedSteps,
          outcome: state.outcome, publicationPerformed: false,
          catalogMutated: false, automaticApproval: false,
        };
      } catch (error) {
        return { ok: false, code: error?.status === 404 ? "JOB_NOT_FOUND" : "PAROL6_STATUS_UNAVAILABLE" };
      }
    },
  });
}

export function createParol6QueueHandler({ handlers, sourceGate, now = () => Date.now(), timeoutMs = STEP_TIMEOUT_MS } = {}) {
  if (!plain(handlers) || STEPS.some(step => typeof handlers[step] !== "function") ||
      typeof sourceGate?.assertProcessAllowed !== "function" || typeof now !== "function" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new TypeError("PAROL6_TRUSTED_HANDLERS_REQUIRED");
  }

  return async function handleParol6Queue(batch, env) {
    for (const message of batch?.messages || []) {
      const body = message?.body;
      if (!validMessage(body)) { message.ack(); continue; }
      let stub;
      try {
        stub = ledger(env, body.jobId);
        const initial = await call(stub, "/job/parol6-worker-get", { jobId: body.jobId });
        const state = initial.state;
        if (!state || state.sourceId !== body.sourceId || state.workflowId !== WORKFLOW_ID ||
            state.idempotencyKey !== body.idempotencyKey) { message.ack(); continue; }
        const claimed = await call(stub, "/job/parol6-claim", { jobId: body.jobId, now: now() });
        if (claimed.claimed !== true) {
          if (claimed.terminal === true) message.ack();
          else retry(message, claimed.retryAfterSeconds || 30);
          continue;
        }
        const claimVersion = claimed.claimVersion;
        let failed = false;
        let terminalAfterStep = false;
        for (const step of STEPS) {
          const current = await call(stub, "/job/parol6-worker-get", { jobId: body.jobId });
          const job = current.state;
          if (job.status !== "running" || job.claimVersion !== claimVersion) { failed = true; break; }
          if (job.completedSteps.includes(step)) continue;
          if (job.currentStep !== step) { failed = true; break; }
          let authorization;
          try {
            authorization = await sourceGate.assertProcessAllowed({
              sourceId: body.sourceId, principal: { authenticated: true, userId: job.userId, threadId: job.threadId },
            });
          } catch {
            failed = true;
            break;
          }
          if (authorization?.ok !== true || authorization.sourceId !== body.sourceId) {
            const held = await call(stub, "/job/parol6-step-result", {
              jobId: body.jobId, claimVersion, step,
              result: { status: "quarantine", reasonCode: "PROCESS_NOT_AUTHORIZED", summary: "PROCESS permission is not currently valid." },
              now: now(),
            });
            if (["needs_review", "failed", "completed"].includes(held.state?.status)) terminalAfterStep = true;
            else failed = true;
            break;
          }
          const heartbeatAt = now();
          await call(stub, "/job/parol6-heartbeat", { jobId: body.jobId, claimVersion, now: heartbeatAt });
          let result;
          try {
            result = await withTimeout(signal => handlers[step]({
              jobId: body.jobId, sourceId: body.sourceId, step,
              priorResults: job.stepResults, signal,
            }), timeoutMs);
          } catch {
            failed = true;
            break;
          }
          if (!validResult(result, body.jobId, step)) { failed = true; break; }
          const saved = await call(stub, "/job/parol6-step-result", {
            jobId: body.jobId, claimVersion, step, result, now: now(),
          });
          if (["completed", "failed", "needs_review"].includes(saved.state?.status)) {
            terminalAfterStep = true;
            break;
          }
        }
        if (failed) retry(message, 30);
        else if (terminalAfterStep) message.ack();
        else {
          const finalState = await call(stub, "/job/parol6-worker-get", { jobId: body.jobId });
          if (["completed", "failed", "needs_review"].includes(finalState.state?.status)) message.ack();
          else retry(message, 30);
        }
      } catch { retry(message, 30); }
    }
  };
}
