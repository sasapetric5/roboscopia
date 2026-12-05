import { normalizeRoboscopiaCrawlUrl } from "./crawler-provider-router.mjs";

// Roboscopia-owned durable job ledger and provider quota primitive.
// This class is source-only until a separately approved Cloudflare binding/deployment.
const JOB_ID = /^[A-Za-z0-9_-]{8,100}$/;
const PROVIDER_ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
function validIsoDate(value) { if (!ISO_DATE.test(value || "")) return false; const parsed = new Date(value + "T00:00:00.000Z"); return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value; }
const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const MAX_REQUEST_BYTES = 16_384;
const JOB_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const QUOTA_TTL_MS = 2 * 24 * 60 * 60 * 1000;
const STATUSES = new Set(["queued", "starting", "running", "completed", "failed", "start_unknown", "dead_letter"]);
const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (code, status = 400) => json({ ok: false, code }, status);
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function validJob(input) {
  return JOB_ID.test(input.jobId || "") && PROVIDER_ID.test(input.providerId || "") &&
    typeof input.sourceUrl === "string" && input.sourceUrl.length <= 2048 && normalizeRoboscopiaCrawlUrl(input.sourceUrl) === input.sourceUrl &&
    Number.isSafeInteger(input.now) && input.now >= 0;
}

export class RoboscopiaJobLedgerDO {
  constructor(ctx) { this.ctx = ctx; }

  async fetch(request) {
    if (request.method !== "POST") return fail("METHOD_NOT_ALLOWED", 405);
    let input;
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > MAX_REQUEST_BYTES) return fail("REQUEST_TOO_LARGE", 413);
      input = JSON.parse(raw);
    } catch { return fail("INVALID_JSON"); }
    if (!plain(input)) return fail("INVALID_REQUEST");
    const path = new URL(request.url).pathname;
    try {
      if (path === "/job/create") return await this.createJob(input);
      if (path === "/job/claim") return await this.claimJob(input);
      if (path === "/job/mark-enqueued") return await this.markEnqueued(input);
      if (path === "/job/get") return await this.getJob(input);
      if (path === "/job/transition") return await this.transition(input);
      if (path === "/quota/claim") return await this.claimQuota(input);
      if (path === "/quota/get") return await this.getQuota(input);
      return fail("NOT_FOUND", 404);
    } catch { return fail("LEDGER_UNAVAILABLE", 503); }
  }

  async createJob(input) {
    if (!validJob(input) || Object.keys(input).some(k => !["jobId","providerId","sourceUrl","now","metadata"].includes(k)) ||
        (input.metadata !== undefined && !plain(input.metadata))) return fail("INVALID_JOB");
    const result = await this.ctx.storage.transaction(async txn => {
      const prior = await txn.get("job");
      if (prior) {
        const same = prior.jobId === input.jobId && prior.providerId === input.providerId && prior.sourceUrl === input.sourceUrl;
        return same ? { created: false, duplicate: true, job: prior } : { created: false, conflict: true };
      }
      const job = {
        version: 1, jobId: input.jobId, providerId: input.providerId, sourceUrl: input.sourceUrl,
        status: "queued", attempts: 0, providerJobId: null, resultKey: null, resultCount: 0,
        errorCode: null, createdAt: input.now, updatedAt: input.now,
        metadata: input.metadata || {}
      };
      await txn.put("job", job);
      return { created: true, duplicate: false, job };
    });
    return json({ ok: true, ...result }, result.conflict ? 409 : 200);
  }


  async claimJob(input) {
    if (typeof input.jobId !== "string" || !JOB_ID.test(input.jobId) ||
        typeof input.url !== "string" || normalizeRoboscopiaCrawlUrl(input.url) !== input.url ||
        !Number.isSafeInteger(input.pageLimit) || input.pageLimit < 1 || input.pageLimit > 20 ||
        !Number.isSafeInteger(input.depth) || input.depth < 0 || input.depth > 2 ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(k => !["jobId","url","pageLimit","depth","now"].includes(k))) return fail("INVALID_JOB");
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("job");
      if (current) {
        if (current.jobId !== input.jobId || current.url !== input.url ||
            current.pageLimit !== input.pageLimit || current.depth !== input.depth) return { conflict: true };
        return { duplicate: true, state: current };
      }
      const state = {
        version: 1, jobId: input.jobId, url: input.url, pageLimit: input.pageLimit, depth: input.depth,
        status: "queued", queueEnqueued: false, attempts: 0, providerId: null, providerJobId: null,
        resultKey: null, resultCount: 0, errorCode: null, createdAt: input.now, updatedAt: input.now
      };
      await txn.put("job", state);
      return { duplicate: false, state };
    });
    if (!result.conflict) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json({ ok: true, ...result }, result.conflict ? 409 : 200);
  }

  async markEnqueued(input) {
    if (typeof input.jobId !== "string" || !JOB_ID.test(input.jobId) ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(k => !["jobId","now"].includes(k))) return fail("INVALID_JOB");
    const result = await this.ctx.storage.transaction(async txn => {
      const state = await txn.get("job");
      if (!state || state.jobId !== input.jobId) return { ok: false, code: "JOB_NOT_FOUND" };
      if (state.status !== "queued") return { ok: false, code: "JOB_STATE_CONFLICT", status: state.status };
      const next = { ...state, queueEnqueued: true, updatedAt: input.now };
      await txn.put("job", next);
      return { ok: true, state: next };
    });
    return json(result, result.ok ? 200 : result.code === "JOB_NOT_FOUND" ? 404 : 409);
  }

  async getJob(input) {
    if (typeof input.jobId !== "string" || !JOB_ID.test(input.jobId) ||
        Object.keys(input).some(k => k !== "jobId")) return fail("INVALID_JOB");
    const job = await this.ctx.storage.get("job");
    const state = job?.jobId === input.jobId ? job : null;
    return json({ ok: true, job: state, state });
  }

  async transition(input) {
    const allowedKeys = ["jobId","from","to","status","now","providerId","providerJobId","resultKey","resultCount","errorCode","incrementAttempt"];
    if (typeof input.jobId !== "string" || !JOB_ID.test(input.jobId) || !Number.isSafeInteger(input.now) || input.now < 0 ||
        (input.from !== undefined && !STATUSES.has(input.from)) || !STATUSES.has(input.to || input.status) ||
        Object.keys(input).some(k => !allowedKeys.includes(k)) ||
        (input.errorCode !== undefined && !CODE.test(input.errorCode)) ||
        (input.providerJobId !== undefined && (typeof input.providerJobId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(input.providerJobId))) ||
        (input.resultKey !== undefined && (typeof input.resultKey !== "string" || input.resultKey.length > 512)) ||
        (input.resultCount !== undefined && (!Number.isSafeInteger(input.resultCount) || input.resultCount < 0 || input.resultCount > 100))) {
      return fail("INVALID_TRANSITION");
    }
    const to = input.to || input.status;
    const transitions = {
      queued: new Set(["starting", "failed", "dead_letter"]),
      starting: new Set(["running", "failed", "start_unknown"]),
      running: new Set(["completed", "failed", "dead_letter"]),
      completed: new Set(), failed: new Set(), start_unknown: new Set(), dead_letter: new Set()
    };
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("job");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "JOB_NOT_FOUND" };
      const from = input.from || current.status;
      if (current.status !== from) return { ok: false, code: "JOB_STATE_CONFLICT", status: current.status };
      if (!transitions[from].has(to)) return { ok: false, code: "TRANSITION_NOT_ALLOWED" };
      const next = { ...current, status: to, updatedAt: input.now };
      if (input.incrementAttempt === true) next.attempts = current.attempts + 1;
      if (input.providerId !== undefined) next.providerId = input.providerId;
      if (input.providerJobId !== undefined) next.providerJobId = input.providerJobId;
      if (input.resultKey !== undefined) next.resultKey = input.resultKey;
      if (input.resultCount !== undefined) next.resultCount = input.resultCount;
      if (input.errorCode !== undefined) next.errorCode = input.errorCode;
      await txn.put("job", next);
      return { ok: true, job: next };
    });
    return json(result, result.ok ? 200 : result.code === "JOB_NOT_FOUND" ? 404 : 409);
  }

  async claimQuota(input) {
    if (!PROVIDER_ID.test(input.providerId || "") || !validIsoDate(input.date) ||
        !JOB_ID.test(input.jobId || "") || !Number.isSafeInteger(input.dailyLimit) ||
        input.dailyLimit < 1 || input.dailyLimit > 100_000 || !Number.isSafeInteger(input.now) ||
        Object.keys(input).some(k => !["providerId","date","jobId","dailyLimit","now"].includes(k))) return fail("INVALID_QUOTA");
    const result = await this.ctx.storage.transaction(async txn => {
      const state = await txn.get("quota") || {
        providerId: input.providerId, date: input.date, count: 0, jobIds: []
      };
      if (state.providerId !== input.providerId || state.date !== input.date) return { ok: false, code: "QUOTA_SCOPE_MISMATCH" };
      if (state.jobIds.includes(input.jobId)) return { ok: true, allowed: true, duplicate: true, count: state.count };
      if (state.count >= input.dailyLimit) return { ok: true, allowed: false, duplicate: false, count: state.count };
      const next = { ...state, count: state.count + 1, jobIds: [...state.jobIds, input.jobId] };
      await txn.put("quota", next);
      return { ok: true, allowed: true, duplicate: false, count: next.count };
    });
    if (result.ok) await this.ctx.storage.setAlarm(input.now + QUOTA_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }

  async getQuota(input) {
    if (!PROVIDER_ID.test(input.providerId || "") || !validIsoDate(input.date) ||
        Object.keys(input).some(k => !["providerId","date"].includes(k))) return fail("INVALID_QUOTA");
    const state = await this.ctx.storage.get("quota");
    if (!state) return json({ ok: true, count: 0, jobIds: [] });
    if (state.providerId !== input.providerId || state.date !== input.date) return fail("QUOTA_SCOPE_MISMATCH", 409);
    return json({ ok: true, count: state.count, jobIds: state.jobIds });
  }

  async alarm() { await this.ctx.storage.deleteAll(); }
}
