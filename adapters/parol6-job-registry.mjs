// Roboscopia PAROL6 job registry: durable, idempotent job state with an append-only event log.
// Storage contract is compatible with a Cloudflare Durable Object storage facade and the test adapter.
// No agent-provided code, arbitrary transitions, or publication actions are accepted here.

const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const WORKFLOW_ID = "parol6-document-v1";
const STATUSES = new Set(["queued", "running", "needs_review", "completed", "failed", "cancelled"]);
const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const TRANSITIONS = {
  queued: new Set(["running", "cancelled"]),
  running: new Set(["running", "needs_review", "completed", "failed", "cancelled"]),
  needs_review: new Set(["running", "cancelled"]),
  completed: new Set(), failed: new Set(), cancelled: new Set(),
};
const MAX_EVENTS = 500;
const MAX_SUMMARY = 500;
const isPlain = value => value !== null && typeof value === "object" &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const json = (body, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});

function validateJob(input) {
  return isPlain(input) && Object.keys(input).every(k => ["jobId", "idempotencyKey", "workflowId", "sourceId", "createdAt"].includes(k)) &&
    JOB_ID.test(input.jobId || "") && IDEMPOTENCY_KEY.test(input.idempotencyKey || "") &&
    input.workflowId === WORKFLOW_ID && JOB_ID.test(input.sourceId || "") &&
    Number.isSafeInteger(input.createdAt) && input.createdAt >= 0;
}

export class Parol6JobRegistry {
  constructor(storage, { now = () => Date.now() } = {}) {
    if (!storage || typeof storage.transaction !== "function") throw new TypeError("PAROL6_STORAGE_REQUIRED");
    this.storage = storage;
    this.now = now;
  }

  async create(input) {
    if (!validateJob(input)) return { ok: false, code: "INVALID_PAROL6_JOB" };
    return this.storage.transaction(async txn => {
      const idemKey = "idem:" + input.idempotencyKey;
      const existingId = await txn.get(idemKey);
      if (existingId) {
        const existing = await txn.get("job:" + existingId);
        if (!existing || existing.sourceId !== input.sourceId || existing.workflowId !== input.workflowId) {
          return { ok: false, code: "IDEMPOTENCY_KEY_CONFLICT" };
        }
        return { ok: true, duplicate: true, job: existing };
      }
      const existing = await txn.get("job:" + input.jobId);
      if (existing) return { ok: false, code: "JOB_ID_CONFLICT" };
      const job = {
        schemaVersion: "1.0.0", jobId: input.jobId, idempotencyKey: input.idempotencyKey,
        workflowId: WORKFLOW_ID, sourceId: input.sourceId, status: "queued",
        createdAt: input.createdAt, updatedAt: input.createdAt, currentStep: null,
        completedSteps: [], outcome: null,
      };
      await txn.put("job:" + input.jobId, job);
      await txn.put(idemKey, input.jobId);
      await this.#event(txn, job, "job_created", input.createdAt, { status: "queued" });
      return { ok: true, duplicate: false, job };
    });
  }

  async get(jobId) {
    if (!JOB_ID.test(jobId || "")) return { ok: false, code: "INVALID_JOB_ID" };
    const job = await this.storage.get("job:" + jobId);
    return job ? { ok: true, job } : { ok: false, code: "JOB_NOT_FOUND" };
  }

  async transition({ jobId, status, now = this.now(), currentStep = null, completedStep = null, outcome = null }) {
    if (!JOB_ID.test(jobId || "") || !STATUSES.has(status) ||
        !Number.isSafeInteger(now) || now < 0 ||
        (currentStep !== null && (typeof currentStep !== "string" || !/^[a-z_]{2,40}$/.test(currentStep))) ||
        (completedStep !== null && (typeof completedStep !== "string" || !/^[a-z_]{2,40}$/.test(completedStep))) ||
        (outcome !== null && (!isPlain(outcome) || Object.keys(outcome).some(k => !["code", "summary"].includes(k)) ||
          (outcome.code !== undefined && !/^[A-Z0-9_]{2,80}$/.test(outcome.code)) ||
          (outcome.summary !== undefined && (typeof outcome.summary !== "string" || outcome.summary.length > MAX_SUMMARY))))) {
      return { ok: false, code: "INVALID_JOB_TRANSITION" };
    }
    return this.storage.transaction(async txn => {
      const key = "job:" + jobId;
      const job = await txn.get(key);
      if (!job) return { ok: false, code: "JOB_NOT_FOUND" };
      if (job.status === status && job.currentStep === currentStep &&
          (!completedStep || job.completedSteps.includes(completedStep))) return { ok: true, duplicate: true, job };
      if (now < job.updatedAt) return { ok: false, code: "STALE_JOB_TIMESTAMP" };
      if (!TRANSITIONS[job.status]?.has(status)) return { ok: false, code: "INVALID_JOB_TRANSITION" };
      if (status === "completed" && job.completedSteps.length !== 5) {
        return { ok: false, code: "PAROL6_STEPS_INCOMPLETE" };
      }
      const next = {
        ...job, status, updatedAt: now,
        currentStep: status === "running" ? currentStep : null,
        completedSteps: completedStep && !job.completedSteps.includes(completedStep)
          ? [...job.completedSteps, completedStep] : job.completedSteps,
        outcome,
      };
      await txn.put(key, next);
      await this.#event(txn, next, "job_status_changed", now, { from: job.status, to: status, currentStep: next.currentStep });
      return { ok: true, job: next };
    });
  }

  async events(jobId) {
    if (!JOB_ID.test(jobId || "")) return { ok: false, code: "INVALID_JOB_ID" };
    const events = await this.storage.get("events:" + jobId) || [];
    return { ok: true, events };
  }

  async #event(txn, job, type, at, details) {
    const key = "events:" + job.jobId;
    const events = await txn.get(key) || [];
    if (events.length >= MAX_EVENTS) throw new Error("PAROL6_EVENT_LIMIT_REACHED");
    events.push({ sequence: events.length + 1, jobId: job.jobId, type, at, details });
    await txn.put(key, events);
  }
}

export class Parol6JobLedgerDO {
  constructor(ctx) {
    this.ctx = ctx;
    this.registry = new Parol6JobRegistry(ctx.storage);
  }

  async fetch(request) {
    if (request.method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);
    const url = new URL(request.url);
    let input;
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > 16_384) return json({ ok: false, code: "REQUEST_TOO_LARGE" }, 413);
      input = JSON.parse(raw);
    } catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
    let result;
    if (url.pathname === "/job/create") result = await this.registry.create(input);
    else if (url.pathname === "/job/get") result = await this.registry.get(input?.jobId);
    else if (url.pathname === "/job/transition") result = await this.registry.transition(input);
    else if (url.pathname === "/job/events") result = await this.registry.events(input?.jobId);
    else return json({ ok: false, code: "NOT_FOUND" }, 404);
    const status = result.ok ? 200 : result.code === "JOB_NOT_FOUND" ? 404 : 409;
    return json(result, status);
  }
}
