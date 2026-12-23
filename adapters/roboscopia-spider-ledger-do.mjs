// Roboscopia-owned Durable Object ledger. This class is intentionally independent
// from CEOAI's SpiderJobLedgerDO, app allowlist and shared five-start quota.
import { normalizeRoboscopiaCrawlUrl } from "./crawler-provider-router.mjs";
const JOB_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DISCOVERY_LEASE_MS = 2 * 60 * 1000;
const PAROL6_LEASE_MS = 2 * 60 * 1000;
const PAROL6_STEPS = ["research", "extraction", "evidence", "rights", "review"];
const PAROL6_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const QUOTA_TTL_MS = 2 * 24 * 60 * 60 * 1000;
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROVIDER_ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const json = (body, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store" },
});
const fail = (code, status = 400) => json({ ok: false, code }, status);
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const validDate = value => typeof value === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + "T00:00:00Z")) &&
  new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;

const TRANSITIONS = Object.freeze({
  queued: new Set(["starting", "failed", "dead_letter"]),
  starting: new Set(["running", "start_unknown", "failed"]),
  running: new Set(["completed", "failed"]),
  start_unknown: new Set(),
  completed: new Set(),
  failed: new Set(),
  dead_letter: new Set(),
});

export class RoboscopiaSpiderLedgerDO {
  constructor(ctx) { this.ctx = ctx; }

  async fetch(request) {
    if (request.method !== "POST") return fail("METHOD_NOT_ALLOWED", 405);
    const path = new URL(request.url).pathname;
    let input;
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > 64_000) return fail("REQUEST_TOO_LARGE", 413);
      input = JSON.parse(raw);
    } catch { return fail("INVALID_JSON"); }
    if (!plain(input)) return fail("INVALID_REQUEST");
    try {
      if (path === "/job/parol6-idempotency-reserve") return await this.reserveParol6Idempotency(input);
      if (path === "/job/parol6-create") return await this.createParol6Job(input);
      if (path === "/job/parol6-get") return await this.getParol6Job(input);
      if (path === "/job/parol6-worker-get") return await this.getParol6WorkerJob(input);
      if (path === "/job/parol6-claim") return await this.claimParol6Job(input);
      if (path === "/job/parol6-heartbeat") return await this.heartbeatParol6Job(input);
      if (path === "/job/parol6-step-result") return await this.recordParol6StepResult(input);
      if (path === "/job/claim") return await this.claimJob(input);
      if (path === "/job/mark-enqueued") return await this.markEnqueued(input);
      if (path === "/job/get") return await this.getJob(input);
      if (path === "/job/transition") return await this.transitionJob(input);
      if (path === "/job/dead-letter") return await this.recordDeadLetter(input);
      if (path === "/job/discovery-claim") return await this.claimDiscoveryJob(input);
      if (path === "/job/discovery-result") return await this.recordDiscoveryResult(input);
      if (path === "/job/pdf-intake-enqueue") return await this.enqueuePdfIntakeJob(input);
      if (path === "/job/pdf-intake-claim") return await this.claimPdfIntakeJob(input);
      if (path === "/job/pdf-intake-result") return await this.recordPdfIntakeResult(input);
      if (path === "/job/pdf-intake-report") return await this.recordPdfIntakeReport(input);
      if (path === "/job/pdf-intake-get") return await this.getPdfIntakeJob(input);
      if (path === "/job/pdf-intelligence-batch") return await this.recordPdfIntelligenceBatch(input);
      if (path === "/job/pdf-intelligence-batches-get") return await this.getPdfIntelligenceBatches(input);
      if (path === "/job/pdf-integrity-manifest") return await this.recordPdfIntegrityManifest(input);
      if (path === "/job/pdf-integrity-manifest-get") return await this.getPdfIntegrityManifest(input);
      if (path === "/quota/claim") return await this.claimQuota(input);
      if (path === "/quota/provider-reserve") return await this.reserveProviderQuota(input);
      if (path === "/pdf/provider-attempt") return await this.recordPdfProviderAttempt(input);
      return fail("NOT_FOUND", 404);
    } catch { return fail("LEDGER_UNAVAILABLE", 503); }
  }

  async claimJob(input) {
    if (!JOB_ID.test(input.jobId || "") || typeof input.url !== "string" || input.url.length > 2048 ||
        normalizeRoboscopiaCrawlUrl(input.url) !== input.url ||
        !Number.isSafeInteger(input.pageLimit) || input.pageLimit < 1 || input.pageLimit > 20 ||
        !Number.isSafeInteger(input.depth) || input.depth < 0 || input.depth > 2 ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !["jobId", "url", "pageLimit", "depth", "now"].includes(key))) {
      return fail("INVALID_JOB");
    }
    const result = await this.ctx.storage.transaction(async txn => {
      const existing = await txn.get("job");
      if (!existing) {
        const state = {
          schemaVersion: 1, jobId: input.jobId, url: input.url,
          pageLimit: input.pageLimit, depth: input.depth,
          status: "queued", queueEnqueued: false, providerId: null, providerJobId: null,
          errorCode: null, resultCount: 0, createdAt: input.now, updatedAt: input.now,
        };
        await txn.put("job", state);
        return { created: true, state };
      }
      const sameRequest = existing.jobId === input.jobId && existing.url === input.url &&
        existing.pageLimit === input.pageLimit && existing.depth === input.depth;
      return sameRequest ? { created: false, duplicate: true, state: existing }
        : { created: false, conflict: true };
    });
    if (result.created) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json({ ok: !result.conflict, ...result }, result.conflict ? 409 : 200);
  }

  async markEnqueued(input) {
    if (!JOB_ID.test(input.jobId || "") || !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !["jobId", "now"].includes(key))) return fail("INVALID_JOB");
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("job");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "JOB_NOT_FOUND" };
      if (current.status !== "queued") return { ok: true, duplicate: true, state: current };
      if (current.queueEnqueued === true) return { ok: true, duplicate: true, state: current };
      if (input.now < current.updatedAt) return { ok: false, code: "STALE_LEDGER_TIMESTAMP" };
      const next = { ...current, queueEnqueued: true, updatedAt: input.now };
      await txn.put("job", next);
      return { ok: true, duplicate: false, state: next };
    });
    return json(result, result.ok ? 200 : 409);
  }

  async getJob(input) {
    if (!JOB_ID.test(input.jobId || "") ||
        Object.keys(input).some(key => key !== "jobId")) return fail("INVALID_JOB");
    const state = await this.ctx.storage.get("job");
    if (!state || state.jobId !== input.jobId) return json({ ok: true, state: null });
    return json({ ok: true, state });
  }

  async transitionJob(input) {
    const allowedKeys = ["jobId", "status", "now", "providerId", "providerJobId", "errorCode", "resultCount"];
    if (!JOB_ID.test(input.jobId || "") || !Number.isSafeInteger(input.now) || input.now < 0 ||
        !Object.hasOwn(TRANSITIONS, input.status) ||
        Object.keys(input).some(key => !allowedKeys.includes(key))) return fail("INVALID_JOB_TRANSITION");
    if (input.providerId !== undefined && !PROVIDER_ID.test(input.providerId)) return fail("INVALID_PROVIDER_ID");
    if (input.providerJobId !== undefined &&
        (typeof input.providerJobId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(input.providerJobId))) return fail("INVALID_PROVIDER_JOB_ID");
    if (input.errorCode !== undefined && !ERROR_CODE.test(input.errorCode)) return fail("INVALID_ERROR_CODE");
    if (input.resultCount !== undefined &&
        (!Number.isSafeInteger(input.resultCount) || input.resultCount < 0 || input.resultCount > 20)) return fail("INVALID_RESULT_COUNT");

    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("job");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "JOB_NOT_FOUND" };
      if (current.status === input.status &&
          (input.providerJobId === undefined || current.providerJobId === input.providerJobId)) {
        return { ok: true, duplicate: true, state: current };
      }
      if (input.now < current.updatedAt) return { ok: false, code: "STALE_LEDGER_TIMESTAMP" };
      if (!TRANSITIONS[current.status]?.has(input.status)) return { ok: false, code: "INVALID_JOB_TRANSITION" };
      if (input.status === "running" && (!input.providerId || !input.providerJobId)) {
        return { ok: false, code: "PROVIDER_JOB_REFERENCE_REQUIRED" };
      }
      if (input.status === "completed" && input.resultCount === undefined) {
        return { ok: false, code: "RESULT_COUNT_REQUIRED" };
      }
      if (input.status === "failed" && !input.errorCode) return { ok: false, code: "ERROR_CODE_REQUIRED" };
      const next = {
        ...current, status: input.status, updatedAt: input.now,
        ...(input.providerId === undefined ? {} : { providerId: input.providerId }),
        ...(input.providerJobId === undefined ? {} : { providerJobId: input.providerJobId }),
        ...(input.errorCode === undefined ? {} : { errorCode: input.errorCode }),
        ...(input.resultCount === undefined ? {} : { resultCount: input.resultCount }),
      };
      await txn.put("job", next);
      return { ok: true, state: next };
    });
    if (result.ok) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }


  async recordDeadLetter(input) {
    if (!JOB_ID.test(input.jobId || "") ||
        !Number.isSafeInteger(input.attempts) || input.attempts < 1 || input.attempts > 20 ||
        !ERROR_CODE.test(input.errorCode || "") ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !["jobId", "attempts", "errorCode", "now"].includes(key))) {
      return fail("INVALID_DEAD_LETTER");
    }
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("job");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "JOB_NOT_FOUND" };
      if (current.deadLetter) return { ok: true, duplicate: true, state: current };
      if (input.now < current.updatedAt) return { ok: false, code: "STALE_LEDGER_TIMESTAMP" };
      const statusAtReceipt = current.status;
      // Never erase an ambiguous provider start or a known running/completed job.
      const nextStatus = statusAtReceipt === "queued" ? "dead_letter" :
        statusAtReceipt === "starting" ? "start_unknown" : statusAtReceipt;
      const next = {
        ...current,
        status: nextStatus,
        updatedAt: input.now,
        deadLetter: {
          receivedAt: input.now,
          attempts: input.attempts,
          errorCode: input.errorCode,
          statusAtReceipt,
        },
      };
      await txn.put("job", next);
      return { ok: true, duplicate: false, state: next };
    });
    if (result.ok) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }

  async claimDiscoveryJob(input) {
    if (!JOB_ID.test(input.jobId || "") || !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !["jobId", "now"].includes(key))) return fail("INVALID_DISCOVERY_CLAIM");
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("job");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "JOB_NOT_FOUND" };
      if (input.now < current.updatedAt) return { ok: false, code: "STALE_LEDGER_TIMESTAMP" };
      if (current.status === "starting" && Number.isSafeInteger(current.leaseUntil) && current.leaseUntil > input.now) {
        return { ok: true, claimed: false, duplicate: true, terminal: false,
          retryAfterSeconds: Math.max(1, Math.ceil((current.leaseUntil - input.now) / 1000)), state: current };
      }
      if (current.status !== "queued" &&
          !(current.status === "starting" && Number.isSafeInteger(current.leaseUntil) && current.leaseUntil <= input.now)) {
        return { ok: true, claimed: false, duplicate: true, terminal: true, state: current };
      }
      const claimVersion = (Number.isSafeInteger(current.claimVersion) ? current.claimVersion : 0) + 1;
      const next = { ...current, status: "starting", claimVersion,
        leaseUntil: input.now + DISCOVERY_LEASE_MS, updatedAt: input.now };
      await txn.put("job", next);
      return { ok: true, claimed: true, duplicate: false, terminal: false,
        claimVersion, leaseUntil: next.leaseUntil, state: next };
    });
    if (result.ok && result.claimed) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }

  async recordDiscoveryResult(input) {
    if (!JOB_ID.test(input.jobId || "") || !plain(input.result) ||
        input.result.jobId !== input.jobId ||
        !["completed", "held"].includes(input.result.status) ||
        !Number.isSafeInteger(input.claimVersion) || input.claimVersion < 1 ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !["jobId", "result", "claimVersion", "now"].includes(key))) {
      return fail("INVALID_DISCOVERY_RESULT");
    }
    const encoded = JSON.stringify(input.result);
    if (new TextEncoder().encode(encoded).byteLength > 48_000) return fail("DISCOVERY_RESULT_TOO_LARGE", 413);
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("job");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "JOB_NOT_FOUND" };
      if (current.discoveryResult) {
        const same = JSON.stringify(current.discoveryResult) === encoded;
        return same && current.claimVersion === input.claimVersion
          ? { ok: true, duplicate: true, state: current }
          : { ok: false, code: "DISCOVERY_RESULT_CONFLICT" };
      }
      if (input.now < current.updatedAt) return { ok: false, code: "STALE_LEDGER_TIMESTAMP" };
      if (current.status !== "starting" || current.claimVersion !== input.claimVersion) {
        return { ok: false, code: "DISCOVERY_LEASE_LOST" };
      }
      const next = {
        ...current, status: input.result.status === "completed" ? "completed" : "failed",
        resultCount: input.result.counts?.pagesFetched ?? 0,
        errorCode: input.result.status === "held" ? (input.result.reasonCode || "DISCOVERY_HELD") : null,
        discoveryResult: input.result, leaseUntil: null, updatedAt: input.now,
      };
      await txn.put("job", next);
      return { ok: true, duplicate: false, state: next };
    });
    if (result.ok) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }


  // PDF intake uses a separate storage key so it cannot collide with the
  // existing crawler/discovery job state stored under "job".
  validatePdfIntakeIdentity(input, allowNow = true) {
    const allowed = ["jobId", "sourceId", "documentId", "downloadUrl", "deliveryHost", "now"];
    if (!JOB_ID.test(input.jobId || "") ||
        typeof input.sourceId !== "string" || !/^src-\d{4,}$/.test(input.sourceId) ||
        typeof input.documentId !== "string" || !/^[a-z0-9][a-z0-9._-]{1,127}$/i.test(input.documentId) ||
        typeof input.downloadUrl !== "string" || input.downloadUrl.length > 2048 ||
        typeof input.deliveryHost !== "string" || !/^[a-z0-9.-]{1,253}$/i.test(input.deliveryHost) ||
        (allowNow && (!Number.isSafeInteger(input.now) || input.now < 0)) ||
        Object.keys(input).some(key => !allowed.includes(key))) return false;
    try {
      const url = new URL(input.downloadUrl);
      if (url.protocol !== "https:" || url.username || url.password || url.port ||
          url.hostname.toLowerCase() !== input.deliveryHost.toLowerCase()) return false;
    } catch { return false; }
    return true;
  }

  async enqueuePdfIntakeJob(input) {
    if (!this.validatePdfIntakeIdentity(input)) return fail("INVALID_PDF_INTAKE_JOB");
    const identity = {
      schemaVersion: 1, jobId: input.jobId, sourceId: input.sourceId,
      documentId: input.documentId, downloadUrl: input.downloadUrl,
      deliveryHost: input.deliveryHost.toLowerCase(),
    };
    const result = await this.ctx.storage.transaction(async txn => {
      const existing = await txn.get("pdfIntakeJob");
      if (!existing) {
        const state = { ...identity, status: "queued", claimVersion: 0,
          leaseUntil: null, result: null, createdAt: input.now, updatedAt: input.now };
        await txn.put("pdfIntakeJob", state);
        return { ok: true, created: true, state };
      }
      const same = Object.keys(identity).every(key => existing[key] === identity[key]);
      return same ? { ok: true, created: false, duplicate: true, state: existing }
        : { ok: false, conflict: true };
    });
    if (result.created) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }

  async claimPdfIntakeJob(input) {
    if (!plain(input) || !JOB_ID.test(input.jobId || "") ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !["jobId", "now"].includes(key))) return fail("INVALID_PDF_INTAKE_CLAIM");
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("pdfIntakeJob");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "PDF_INTAKE_JOB_NOT_FOUND" };
      if (input.now < current.updatedAt) return { ok: false, code: "STALE_LEDGER_TIMESTAMP" };
      if (current.status === "starting" && Number.isSafeInteger(current.leaseUntil) && current.leaseUntil > input.now) {
        return { ok: true, claimed: false, terminal: false,
          retryAfterSeconds: Math.max(1, Math.ceil((current.leaseUntil - input.now) / 1000)), state: current };
      }
      if (current.status !== "queued" &&
          !(current.status === "starting" && Number.isSafeInteger(current.leaseUntil) && current.leaseUntil <= input.now)) {
        return { ok: true, claimed: false, terminal: true, state: current };
      }
      const claimVersion = current.claimVersion + 1;
      const next = { ...current, status: "starting", claimVersion,
        leaseUntil: input.now + DISCOVERY_LEASE_MS, updatedAt: input.now };
      await txn.put("pdfIntakeJob", next);
      return { ok: true, claimed: true, claimVersion, leaseUntil: next.leaseUntil, state: next };
    });
    if (result.ok && result.claimed) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }

  async recordPdfIntakeResult(input) {
    const allowed = ["jobId", "claimVersion", "summary", "now"];
    if (!plain(input) || !JOB_ID.test(input.jobId || "") ||
        !Number.isSafeInteger(input.claimVersion) || input.claimVersion < 1 ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        !plain(input.summary) || Object.keys(input).some(key => !allowed.includes(key))) {
      return fail("INVALID_PDF_INTAKE_RESULT");
    }
    const summary = input.summary;
    const summaryKeys = new Set([
      "schemaVersion", "jobId", "status", "sourceId", "documentId", "modelId",
      "documentSha256", "candidateCount", "intelligenceBatchCount", "reasonCodes", "generatedAt",
      "reportPersisted", "publication", "catalogMutation", "factualVerification",
    ]);
    if (Object.keys(summary).some(key => !summaryKeys.has(key)) ||
        summary.schemaVersion !== 1 || summary.jobId !== input.jobId ||
        !["completed", "held", "quarantined"].includes(summary.status) ||
        typeof summary.sourceId !== "string" || !/^src-\d{4,}$/.test(summary.sourceId) ||
        typeof summary.documentId !== "string" ||
        (summary.modelId !== null && typeof summary.modelId !== "string") ||
        (summary.documentSha256 !== null && !/^[a-f0-9]{64}$/.test(summary.documentSha256)) ||
        !Number.isSafeInteger(summary.candidateCount) || summary.candidateCount < 0 || summary.candidateCount > 1000 ||
        !Number.isSafeInteger(summary.intelligenceBatchCount) || summary.intelligenceBatchCount < 0 || summary.intelligenceBatchCount > 5 ||
        (summary.status === "completed" && summary.intelligenceBatchCount < 1) ||
        !Array.isArray(summary.reasonCodes) || summary.reasonCodes.length > 20 ||
        summary.reasonCodes.some(code => typeof code !== "string" || !/^[A-Z0-9_]{2,80}$/.test(code)) ||
        typeof summary.generatedAt !== "string" || !Number.isFinite(Date.parse(summary.generatedAt)) ||
        typeof summary.reportPersisted !== "boolean" ||
        summary.publication !== false || summary.catalogMutation !== false || summary.factualVerification !== false ||
        (summary.status !== "held" && summary.reportPersisted !== true)) {
      return fail("INVALID_PDF_INTAKE_SUMMARY");
    }
    const encoded = JSON.stringify(summary);
    if (new TextEncoder().encode(encoded).byteLength > 48_000) return fail("PDF_INTAKE_RESULT_TOO_LARGE", 413);
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("pdfIntakeJob");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "PDF_INTAKE_JOB_NOT_FOUND" };
      if (current.result) {
        const same = JSON.stringify(current.result) === encoded;
        return same && current.claimVersion === input.claimVersion
          ? { ok: true, duplicate: true, state: current }
          : { ok: false, code: "PDF_INTAKE_RESULT_CONFLICT" };
      }
      if (input.now < current.updatedAt) return { ok: false, code: "STALE_LEDGER_TIMESTAMP" };
      if (current.status !== "starting" || current.claimVersion !== input.claimVersion ||
          !Number.isSafeInteger(current.leaseUntil) || current.leaseUntil <= input.now) {
        return { ok: false, code: "PDF_INTAKE_LEASE_LOST" };
      }
      if (summary.sourceId !== current.sourceId || summary.documentId !== current.documentId) {
        return { ok: false, code: "PDF_INTAKE_IDENTITY_MISMATCH" };
      }
      const next = { ...current, status: summary.status, result: summary,
        leaseUntil: null, updatedAt: input.now };
      await txn.put("pdfIntakeJob", next);
      return { ok: true, duplicate: false, state: next };
    });
    if (result.ok) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }

  async recordPdfIntakeReport(input) {
    const allowed = ["jobId", "claimVersion", "report"];
    if (!plain(input) || !JOB_ID.test(input.jobId || "") || !Number.isSafeInteger(input.claimVersion) || input.claimVersion < 1 || !plain(input.report) || Object.keys(input).some(key => !allowed.includes(key))) return fail("INVALID_PDF_INTAKE_REPORT");
    const report = input.report;
    const encoded = JSON.stringify(report);
    if (new TextEncoder().encode(encoded).byteLength > 48_000 || report.schemaVersion !== 1 || report.jobId !== input.jobId || report.claimVersion !== input.claimVersion || typeof report.sourceId !== "string" || !/^src-[0-9]{4,}$/.test(report.sourceId) || typeof report.documentId !== "string" || typeof report.modelId !== "string" || !/^[a-f0-9]{64}$/.test(report.documentSha256 || "") || !Number.isSafeInteger(report.pageCount) || report.pageCount < 1 || report.pageCount > 10 || !Number.isSafeInteger(report.candidateCount) || report.candidateCount < 0 || report.candidateCount > 100 || !Array.isArray(report.candidates) || report.candidates.length !== report.candidateCount || typeof report.generatedAt !== "string" || !Number.isFinite(Date.parse(report.generatedAt)) || report.policy?.reviewStatus !== "extracted_unverified" || report.policy?.factualVerification !== false || report.policy?.automaticApproval !== false || report.policy?.catalogMutation !== false || report.policy?.publication !== false || report.policy?.originalPdfPersisted !== false || report.policy?.publicDisplayRightsImplied !== false) return fail("INVALID_PDF_INTAKE_REPORT");
    for (const candidate of report.candidates) {
      if (!plain(candidate) || candidate.reviewStatus !== "extracted_unverified" || candidate.factualVerification !== "not_performed" || candidate.documentSha256 !== report.documentSha256 || !plain(candidate.evidenceLocator) || !Number.isSafeInteger(candidate.evidenceLocator.page) || candidate.evidenceLocator.page < 1 || candidate.evidenceLocator.page > report.pageCount || !Number.isSafeInteger(candidate.evidenceLocator.line) || candidate.evidenceLocator.line < 1 || typeof candidate.evidenceQuote !== "string" || candidate.evidenceQuote.length > 500) return fail("INVALID_PDF_INTAKE_CANDIDATE");
    }
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("pdfIntakeJob");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "PDF_INTAKE_JOB_NOT_FOUND" };
      if (current.status !== "starting" || current.claimVersion !== input.claimVersion || !Number.isSafeInteger(current.leaseUntil) || current.leaseUntil <= Date.now()) return { ok: false, code: "PDF_INTAKE_LEASE_LOST" };
      if (report.sourceId !== current.sourceId || report.documentId !== current.documentId) return { ok: false, code: "PDF_INTAKE_IDENTITY_MISMATCH" };
      const existing = await txn.get("pdfIntakeReport");
      if (existing) {
        const stable = value => ({
          sourceId: value.sourceId, documentId: value.documentId, modelId: value.modelId,
          sourceUrl: value.sourceUrl, finalUrl: value.finalUrl,
          documentSha256: value.documentSha256, pageCount: value.pageCount,
          candidateCount: value.candidateCount, candidates: value.candidates, policy: value.policy,
        });
        return JSON.stringify(stable(existing)) === JSON.stringify(stable(report))
          ? { ok: true, duplicate: true }
          : { ok: false, code: "PDF_INTAKE_REPORT_CONFLICT" };
      }
      await txn.put("pdfIntakeReport", report);
      return { ok: true, duplicate: false };
    });
    return json(result, result.ok ? 200 : 409);
  }
  async getPdfIntakeJob(input) {
    if (!plain(input) || !JOB_ID.test(input.jobId || "") ||
        Object.keys(input).some(key => key !== "jobId")) return fail("INVALID_PDF_INTAKE_JOB");
    const state = await this.ctx.storage.get("pdfIntakeJob");
    if (!state || state.jobId !== input.jobId) return json({ ok: true, state: null, report: null });
    const report = await this.ctx.storage.get("pdfIntakeReport");
    return json({ ok: true, state, report: report ?? null });
  }

  async recordPdfIntelligenceBatch(input) {
    if (!plain(input) || !JOB_ID.test(input.jobId || "") ||
        !Number.isSafeInteger(input.claimVersion) || input.claimVersion < 1 ||
        !plain(input.batch) || Object.keys(input).some(key => !["jobId", "claimVersion", "batch"].includes(key))) {
      return fail("INVALID_PDF_INTELLIGENCE_BATCH");
    }
    const batch = input.batch;
    const allowed = ["schemaVersion", "batchId", "jobId", "sourceId", "documentId", "sha256",
      "pageStart", "pageEnd", "pages", "charCount", "factualVerification", "catalogMutation", "publication"];
    if (Object.keys(batch).some(key => !allowed.includes(key)) ||
        batch.schemaVersion !== 1 || batch.jobId !== input.jobId ||
        typeof batch.documentId !== "string" || !batch.documentId ||
        !/^src-\d{4,}$/.test(batch.sourceId || "") ||
        !/^[a-f0-9]{64}$/.test(batch.sha256 || "") ||
        !Number.isSafeInteger(batch.pageStart) || batch.pageStart < 1 ||
        !Number.isSafeInteger(batch.pageEnd) || batch.pageEnd < batch.pageStart || batch.pageEnd > 10 ||
        batch.pageEnd - batch.pageStart > 1 ||
        batch.batchId !== batch.documentId + ":p" + batch.pageStart + "-" + batch.pageEnd ||
        !Array.isArray(batch.pages) || batch.pages.length !== batch.pageEnd - batch.pageStart + 1 ||
        !Number.isSafeInteger(batch.charCount) || batch.charCount < 0 || batch.charCount > 12_000 ||
        batch.factualVerification !== false || batch.catalogMutation !== false || batch.publication !== false) {
      return fail("INVALID_PDF_INTELLIGENCE_BATCH");
    }
    let charCount = 0;
    for (let index = 0; index < batch.pages.length; index += 1) {
      const page = batch.pages[index];
      if (!plain(page) || Object.keys(page).some(key => !["pageNumber", "text"].includes(key)) ||
          page.pageNumber !== batch.pageStart + index || typeof page.text !== "string" ||
          page.text.length > 12_000) return fail("INVALID_PDF_INTELLIGENCE_BATCH_PAGE");
      charCount += page.text.length;
    }
    if (charCount !== batch.charCount || charCount > 12_000 ||
        !batch.pages.some(page => page.text.trim().length > 0)) return fail("PDF_INTELLIGENCE_BATCH_SIZE_INVALID");

    const stored = {
      schemaVersion: batch.schemaVersion, batchId: batch.batchId, jobId: batch.jobId,
      sourceId: batch.sourceId, documentId: batch.documentId, sha256: batch.sha256,
      pageStart: batch.pageStart, pageEnd: batch.pageEnd, pages: batch.pages,
      charCount: batch.charCount, factualVerification: false, catalogMutation: false, publication: false,
    };
    const key = "pdfIntelligenceBatch:" + input.jobId + ":" + batch.batchId;
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("pdfIntakeJob");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "PDF_INTAKE_JOB_NOT_FOUND" };
      const checkedAt = Date.now();
      if (current.status !== "starting" || current.claimVersion !== input.claimVersion ||
          !Number.isSafeInteger(current.leaseUntil) || current.leaseUntil <= checkedAt) {
        return { ok: false, code: "PDF_INTAKE_LEASE_LOST" };
      }
      if (current.sourceId !== stored.sourceId || current.documentId !== stored.documentId) {
        return { ok: false, code: "PDF_INTELLIGENCE_BATCH_IDENTITY_MISMATCH" };
      }
      const existing = await txn.get(key);
      if (existing) return JSON.stringify(existing) === JSON.stringify(stored)
        ? { ok: true, duplicate: true } : { ok: false, code: "PDF_INTELLIGENCE_BATCH_CONFLICT" };
      const index = await txn.get("pdfIntelligenceBatchIndex") || [];
      if (!Array.isArray(index) || index.length >= 5) return { ok: false, code: "PDF_INTELLIGENCE_BATCH_LIMIT_EXCEEDED" };
      await txn.put(key, stored);
      await txn.put("pdfIntelligenceBatchIndex", [...index, batch.batchId]);
      return { ok: true, duplicate: false };
    });
    return json(result, result.ok ? 200 : 409);
  }

  async getPdfIntelligenceBatches(input) {
    if (!plain(input) || !JOB_ID.test(input.jobId || "") ||
        Object.keys(input).some(key => key !== "jobId")) return fail("INVALID_PDF_INTELLIGENCE_BATCH_QUERY");
    const current = await this.ctx.storage.get("pdfIntakeJob");
    if (!current || current.jobId !== input.jobId) return json({ ok: true, batches: [] });
    const index = await this.ctx.storage.get("pdfIntelligenceBatchIndex") || [];
    if (!Array.isArray(index) || index.length > 5) return fail("PDF_INTELLIGENCE_BATCH_INDEX_INVALID", 500);
    const batches = [];
    for (const batchId of index) {
      if (typeof batchId !== "string") return fail("PDF_INTELLIGENCE_BATCH_INDEX_INVALID", 500);
      const batch = await this.ctx.storage.get("pdfIntelligenceBatch:" + input.jobId + ":" + batchId);
      if (batch) batches.push(batch);
    }
    return json({ ok: true, batches });
  }

  // Immutable full-document integrity receipt. A complete record can only be
  // written by the current intake lease after a successful contiguous Range sweep.
  async recordPdfIntegrityManifest(input) {
    if (!plain(input) || !JOB_ID.test(input.jobId || "") ||
        !Number.isSafeInteger(input.claimVersion) || input.claimVersion < 1 ||
        !plain(input.manifest) ||
        Object.keys(input).some(key => !["jobId", "claimVersion", "manifest"].includes(key))) {
      return fail("INVALID_PDF_INTEGRITY_MANIFEST");
    }
    const manifest = input.manifest;
    const allowed = ["schemaVersion", "jobId", "claimVersion", "sourceId", "documentId",
      "sourceUrl", "sourceHost", "totalBytes", "validatorType", "validator", "sha256",
      "rangeCount", "coverageStart", "coverageEnd", "coveredBytes", "coverageComplete",
      "status", "verifiedAt"];
    let parsedUrl;
    try { parsedUrl = new URL(manifest.sourceUrl); } catch { return fail("INVALID_PDF_INTEGRITY_MANIFEST"); }
    const validatorValid = manifest.validatorType === "etag"
      ? typeof manifest.validator === "string" && manifest.validator.length <= 512 &&
        manifest.validator.length > 0 && !/^W\//i.test(manifest.validator)
      : manifest.validatorType === "last-modified" && typeof manifest.validator === "string" &&
        manifest.validator.length > 0 && manifest.validator.length <= 128 &&
        Number.isFinite(Date.parse(manifest.validator));
    if (Object.keys(manifest).some(key => !allowed.includes(key)) ||
        manifest.schemaVersion !== 1 || manifest.jobId !== input.jobId ||
        manifest.claimVersion !== input.claimVersion || !/^src-[0-9]{4,}$/.test(manifest.sourceId || "") ||
        typeof manifest.documentId !== "string" || !/^[a-z0-9][a-z0-9._-]{1,127}$/i.test(manifest.documentId) ||
        typeof manifest.sourceUrl !== "string" || manifest.sourceUrl.length > 2048 ||
        parsedUrl.protocol !== "https:" || parsedUrl.username || parsedUrl.password || parsedUrl.port ||
        parsedUrl.toString() !== manifest.sourceUrl ||
        typeof manifest.sourceHost !== "string" || parsedUrl.hostname.toLowerCase() !== manifest.sourceHost.toLowerCase() ||
        !Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes < 8 || manifest.totalBytes > 64 * 1024 * 1024 ||
        !validatorValid || !/^[a-f0-9]{64}$/.test(manifest.sha256 || "") ||
        !Number.isSafeInteger(manifest.rangeCount) || manifest.rangeCount < 1 || manifest.rangeCount > 4096 ||
        manifest.coverageStart !== 0 || manifest.coverageEnd !== manifest.totalBytes - 1 ||
        manifest.coveredBytes !== manifest.totalBytes || manifest.coverageComplete !== true ||
        manifest.status !== "complete" || !Number.isSafeInteger(manifest.verifiedAt) || manifest.verifiedAt < 0) {
      return fail("INVALID_PDF_INTEGRITY_MANIFEST");
    }
    const stored = {
      schemaVersion: 1, jobId: manifest.jobId, claimVersion: manifest.claimVersion,
      sourceId: manifest.sourceId, documentId: manifest.documentId,
      sourceUrl: manifest.sourceUrl, sourceHost: manifest.sourceHost.toLowerCase(),
      totalBytes: manifest.totalBytes, validatorType: manifest.validatorType,
      validator: manifest.validator, sha256: manifest.sha256, rangeCount: manifest.rangeCount,
      coverageStart: 0, coverageEnd: manifest.totalBytes - 1,
      coveredBytes: manifest.totalBytes, coverageComplete: true,
      status: "complete", verifiedAt: manifest.verifiedAt,
    };
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("pdfIntakeJob");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "PDF_INTAKE_JOB_NOT_FOUND" };
      const checkedAt = Date.now();
      if (current.status !== "starting" || current.claimVersion !== input.claimVersion ||
          !Number.isSafeInteger(current.leaseUntil) || current.leaseUntil <= checkedAt ||
          stored.verifiedAt < current.updatedAt || stored.verifiedAt > checkedAt) {
        return { ok: false, code: "PDF_INTAKE_LEASE_LOST" };
      }
      if (current.sourceId !== stored.sourceId || current.documentId !== stored.documentId ||
          current.downloadUrl !== stored.sourceUrl || current.deliveryHost.toLowerCase() !== stored.sourceHost) {
        return { ok: false, code: "PDF_INTEGRITY_MANIFEST_IDENTITY_MISMATCH" };
      }
      const existing = await txn.get("pdfIntegrityManifest");
      if (existing) return JSON.stringify(existing) === JSON.stringify(stored)
        ? { ok: true, duplicate: true, manifest: existing }
        : { ok: false, code: "PDF_INTEGRITY_MANIFEST_CONFLICT" };
      await txn.put("pdfIntegrityManifest", stored);
      return { ok: true, duplicate: false, manifest: stored };
    });
    return json(result, result.ok ? 200 : 409);
  }

  async getPdfIntegrityManifest(input) {
    if (!plain(input) || !JOB_ID.test(input.jobId || "") ||
        Object.keys(input).some(key => key !== "jobId")) return fail("INVALID_PDF_INTEGRITY_MANIFEST_QUERY");
    const current = await this.ctx.storage.get("pdfIntakeJob");
    if (!current || current.jobId !== input.jobId) return json({ ok: true, manifest: null });
    return json({ ok: true, manifest: (await this.ctx.storage.get("pdfIntegrityManifest")) ?? null });
  }

  async claimQuota(input) {
    if (!PROVIDER_ID.test(input.providerId || "") || !validDate(input.date) ||
        !JOB_ID.test(input.jobId || "") || !Number.isSafeInteger(input.dailyLimit) ||
        input.dailyLimit < 1 || input.dailyLimit > 10_000 ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !["providerId", "date", "jobId", "dailyLimit", "now"].includes(key))) {
      return fail("INVALID_QUOTA_REQUEST");
    }
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("quota") || {
        providerId: input.providerId, date: input.date, count: 0, jobIds: [],
      };
      if (current.providerId !== input.providerId || current.date !== input.date) {
        return { ok: false, code: "QUOTA_SCOPE_MISMATCH" };
      }
      if (current.jobIds.includes(input.jobId)) {
        return { ok: true, allowed: true, duplicate: true, count: current.count, limit: input.dailyLimit };
      }
      if (current.count >= input.dailyLimit) {
        return { ok: true, allowed: false, duplicate: false, count: current.count, limit: input.dailyLimit };
      }
      const next = { ...current, count: current.count + 1, jobIds: [...current.jobIds, input.jobId] };
      await txn.put("quota", next);
      return { ok: true, allowed: true, duplicate: false, count: next.count, limit: input.dailyLimit };
    });
    if (result.ok) await this.ctx.storage.setAlarm(input.now + QUOTA_TTL_MS);
    return json(result);
  }


  // Atomic, one-shot reservation for a PDF-intelligence provider attempt.
  // The Durable Object is addressed by quotaGroup + UTC date so concurrent
  // workers serialize against the same free-request budget.
  async reserveProviderQuota(input) {
    const allowed = ["credentialId", "providerId", "quotaGroup", "idempotencyKey",
      "batchId", "dailyLimit", "now", "credentialReady", "freeUseConfirmed",
      "modelBenchmarkPassed", "requestBudgetRemaining"];
    const ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
    if (!plain(input) ||
        !ID.test(input.credentialId || "") || !ID.test(input.providerId || "") ||
        !ID.test(input.quotaGroup || "") ||
        typeof input.idempotencyKey !== "string" || !/^[A-Za-z0-9:._-]{1,200}$/.test(input.idempotencyKey) ||
        typeof input.batchId !== "string" || !/^[A-Za-z0-9:._-]{1,160}$/.test(input.batchId) ||
        !Number.isSafeInteger(input.dailyLimit) || input.dailyLimit < 1 || input.dailyLimit > 10_000 ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        input.credentialReady !== true || input.freeUseConfirmed !== true ||
        input.modelBenchmarkPassed !== true || input.requestBudgetRemaining !== true ||
        Object.keys(input).some(key => !allowed.includes(key))) {
      return fail("INVALID_PROVIDER_QUOTA_RESERVATION");
    }
    const date = new Date(input.now).toISOString().slice(0, 10);
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("providerQuota") || {
        schemaVersion: 1, quotaGroup: input.quotaGroup, date,
        count: 0, reservations: {},
      };
      if (current.quotaGroup !== input.quotaGroup || current.date !== date) {
        return { ok: false, code: "PROVIDER_QUOTA_SCOPE_MISMATCH" };
      }
      const previous = current.reservations[input.idempotencyKey];
      if (previous) {
        const same = previous.credentialId === input.credentialId &&
          previous.providerId === input.providerId && previous.batchId === input.batchId;
        return same
          ? { ok: true, reserved: false, duplicate: true, category: "reservation_already_consumed",
              remainingRequests: Math.max(0, input.dailyLimit - current.count) }
          : { ok: false, code: "PROVIDER_QUOTA_IDEMPOTENCY_CONFLICT" };
      }
      if (current.count >= input.dailyLimit) {
        return { ok: true, reserved: false, duplicate: false, category: "quota_exhausted",
          remainingRequests: 0 };
      }
      const reservation = {
        credentialId: input.credentialId, providerId: input.providerId,
        batchId: input.batchId, reservedAt: input.now,
      };
      const next = {
        ...current, count: current.count + 1,
        reservations: { ...current.reservations, [input.idempotencyKey]: reservation },
      };
      await txn.put("providerQuota", next);
      return { ok: true, reserved: true, duplicate: false,
        remainingRequests: Math.max(0, input.dailyLimit - next.count) };
    });
    if (result.ok && result.reserved) await this.ctx.storage.setAlarm(input.now + QUOTA_TTL_MS);
    return json({
      ...result,
      ...(result.reserved ? {
        billingMode: "free", spendCeilingUsd: 0,
        authorization: {
          credentialReady: true, freeUseConfirmed: true,
          modelBenchmarkPassed: true, requestBudgetRemaining: true,
        },
      } : {}),
    }, result.ok ? 200 : 409);
  }


  // A dedicated per-batch Durable Object stores compact PDF provider attempt
  // receipts. It is deliberately separate from crawler and quota state.
  async recordPdfProviderAttempt(input) {
    const allowed = ["attemptId", "batchId", "documentId", "sourceId",
      "documentSha256", "attemptNumber", "credentialId", "providerId",
      "quotaGroup", "quotaReserved", "remainingRequests", "status",
      "category", "retryable", "credentialMustPause", "recordedAt"];
    const ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
    const STATUS = new Set(["quota_reservation_blocked", "runtime_deadline_exceeded",
      "provider_request_blocked", "candidates_ready_for_review", "no_claims_found",
      "intelligence_validation_failed", "execution_failed"]);
    const CATEGORY = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
    if (!plain(input) ||
        typeof input.attemptId !== "string" || !/^[A-Za-z0-9:._-]{1,200}$/.test(input.attemptId) ||
        typeof input.batchId !== "string" || !/^[A-Za-z0-9:._-]{1,160}$/.test(input.batchId) ||
        typeof input.documentId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/.test(input.documentId) ||
        typeof input.sourceId !== "string" || !/^src-\d{4,}$/.test(input.sourceId) ||
        !/^[a-f0-9]{64}$/.test(input.documentSha256 || "") ||
        !Number.isSafeInteger(input.attemptNumber) || input.attemptNumber < 1 || input.attemptNumber > 3 ||
        !ID.test(input.credentialId || "") || !ID.test(input.providerId || "") || !ID.test(input.quotaGroup || "") ||
        typeof input.quotaReserved !== "boolean" ||
        !(input.remainingRequests === null || (Number.isSafeInteger(input.remainingRequests) && input.remainingRequests >= 0)) ||
        !STATUS.has(input.status) ||
        !(input.category === null || (typeof input.category === "string" && CATEGORY.test(input.category))) ||
        typeof input.retryable !== "boolean" || typeof input.credentialMustPause !== "boolean" ||
        !Number.isSafeInteger(input.recordedAt) || input.recordedAt < 0 ||
        input.attemptId !== input.batchId + ":" + input.attemptNumber ||
        Object.keys(input).some(key => !allowed.includes(key))) {
      return fail("INVALID_PDF_PROVIDER_ATTEMPT");
    }
    const record = { schemaVersion: 1, ...input };
    const encoded = JSON.stringify(record);
    if (new TextEncoder().encode(encoded).byteLength > 4096) return fail("PDF_PROVIDER_ATTEMPT_TOO_LARGE", 413);
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("pdfProviderAttempts") || {
        schemaVersion: 1, batchId: input.batchId, documentId: input.documentId,
        sourceId: input.sourceId, documentSha256: input.documentSha256, attempts: {},
      };
      if (current.batchId !== input.batchId || current.documentId !== input.documentId ||
          current.sourceId !== input.sourceId || current.documentSha256 !== input.documentSha256) {
        return { ok: false, code: "PDF_PROVIDER_ATTEMPT_SCOPE_CONFLICT" };
      }
      const previous = current.attempts[input.attemptId];
      if (previous) {
        return JSON.stringify(previous) === encoded
          ? { ok: true, duplicate: true, record: previous }
          : { ok: false, code: "PDF_PROVIDER_ATTEMPT_IDEMPOTENCY_CONFLICT" };
      }
      if (Object.keys(current.attempts).length >= 3) {
        return { ok: false, code: "PDF_PROVIDER_ATTEMPT_LIMIT_EXCEEDED" };
      }
      const next = { ...current, attempts: { ...current.attempts, [input.attemptId]: record } };
      await txn.put("pdfProviderAttempts", next);
      return { ok: true, duplicate: false, record };
    });
    if (result.ok && !result.duplicate) await this.ctx.storage.setAlarm(input.recordedAt + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }


  // Global idempotency index prevents the same tenant-scoped request key
  // from creating jobs under different per-job Durable Object names.
  async reserveParol6Idempotency(input) {
    const allowed = ["idempotencyKey", "jobId", "sourceId", "workflowId", "userId", "threadId", "now"];
    if (!plain(input) || !PAROL6_ID.test(input.idempotencyKey || "") ||
        !PAROL6_ID.test(input.jobId || "") || !PAROL6_ID.test(input.sourceId || "") ||
        input.workflowId !== "parol6-document-v1" ||
        !PAROL6_ID.test(input.userId || "") || !PAROL6_ID.test(input.threadId || "") ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !allowed.includes(key))) return fail("INVALID_PAROL6_IDEMPOTENCY_RESERVATION");
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("parol6IdempotencyIndex") || { schemaVersion: 1, entries: {} };
      const entries = Object.fromEntries(Object.entries(current.entries || {})
        .filter(([, entry]) => Number.isSafeInteger(entry.expiresAt) && entry.expiresAt > input.now));
      const identity = {
        jobId: input.jobId, sourceId: input.sourceId, workflowId: input.workflowId,
        userId: input.userId, threadId: input.threadId,
      };
      const previous = entries[input.idempotencyKey];
      if (previous) {
        const same = Object.keys(identity).every(key => previous[key] === identity[key]);
        return same ? { ok: true, duplicate: true, jobId: previous.jobId }
          : { ok: false, code: "PAROL6_IDEMPOTENCY_KEY_CONFLICT" };
      }
      if (Object.keys(entries).length >= 10_000) {
        return { ok: false, code: "PAROL6_IDEMPOTENCY_INDEX_CAPACITY" };
      }
      entries[input.idempotencyKey] = { ...identity, expiresAt: input.now + JOB_TTL_MS };
      await txn.put("parol6IdempotencyIndex", { schemaVersion: 1, entries });
      return { ok: true, duplicate: false, jobId: input.jobId };
    });
    if (result.ok) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }

  // PAROL6 state is isolated from crawler/PDF records while reusing this
  // existing per-job Durable Object. Every write is fenced by claimVersion.
  async createParol6Job(input) {
    const allowed = ["jobId", "sourceId", "workflowId", "idempotencyKey", "userId", "threadId", "now"];
    if (!plain(input) || !PAROL6_ID.test(input.jobId || "") ||
        !PAROL6_ID.test(input.sourceId || "") || input.workflowId !== "parol6-document-v1" ||
        !PAROL6_ID.test(input.idempotencyKey || "") ||
        !PAROL6_ID.test(input.userId || "") || !PAROL6_ID.test(input.threadId || "") ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !allowed.includes(key))) return fail("INVALID_PAROL6_JOB");
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("parol6Job");
      const identity = {
        jobId: input.jobId, sourceId: input.sourceId, workflowId: input.workflowId,
        idempotencyKey: input.idempotencyKey, userId: input.userId, threadId: input.threadId,
      };
      if (current) {
        const same = Object.keys(identity).every(key => current[key] === identity[key]);
        return same ? { ok: true, created: false, duplicate: true, state: current }
          : { ok: false, code: "PAROL6_JOB_IDENTITY_CONFLICT" };
      }
      const state = {
        schemaVersion: 1, ...identity, status: "queued", currentStep: "research",
        completedSteps: [], stepResults: {}, claimVersion: 0, leaseUntil: null,
        outcome: null, createdAt: input.now, updatedAt: input.now,
      };
      await txn.put("parol6Job", state);
      return { ok: true, created: true, duplicate: false, state };
    });
    if (result.ok && result.created) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }

  async getParol6Job(input) {
    if (!plain(input) || !PAROL6_ID.test(input.jobId || "") ||
        !PAROL6_ID.test(input.userId || "") || !PAROL6_ID.test(input.threadId || "") ||
        Object.keys(input).some(key => !["jobId", "userId", "threadId"].includes(key))) {
      return fail("INVALID_PAROL6_JOB_QUERY");
    }
    const state = await this.ctx.storage.get("parol6Job");
    if (!state || state.jobId !== input.jobId ||
        state.userId !== input.userId || state.threadId !== input.threadId) {
      return json({ ok: false, code: "PAROL6_JOB_NOT_FOUND" }, 404);
    }
    return json({ ok: true, state });
  }


  // Internal queue-consumer read. This endpoint is only reachable through the
  // Worker-owned Durable Object binding; public status reads remain owner-scoped.
  async getParol6WorkerJob(input) {
    if (!plain(input) || !PAROL6_ID.test(input.jobId || "") ||
        Object.keys(input).some(key => key !== "jobId")) return fail("INVALID_PAROL6_WORKER_QUERY");
    const state = await this.ctx.storage.get("parol6Job");
    if (!state || state.jobId !== input.jobId) return fail("PAROL6_JOB_NOT_FOUND", 404);
    return json({ ok: true, state });
  }

  async claimParol6Job(input) {
    if (!plain(input) || !PAROL6_ID.test(input.jobId || "") ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !["jobId", "now"].includes(key))) return fail("INVALID_PAROL6_CLAIM");
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("parol6Job");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "PAROL6_JOB_NOT_FOUND" };
      if (input.now < current.updatedAt) return { ok: false, code: "STALE_LEDGER_TIMESTAMP" };
      if (["completed", "failed", "cancelled", "needs_review"].includes(current.status)) {
        return { ok: true, claimed: false, terminal: true, state: current };
      }
      if (current.status === "running" && Number.isSafeInteger(current.leaseUntil) &&
          current.leaseUntil > input.now) {
        return { ok: true, claimed: false, terminal: false,
          retryAfterSeconds: Math.max(1, Math.ceil((current.leaseUntil - input.now) / 1000)), state: current };
      }
      const nextStep = PAROL6_STEPS.find(step => !current.completedSteps.includes(step));
      if (!nextStep) return { ok: false, code: "PAROL6_STEP_STATE_INCONSISTENT" };
      const claimVersion = current.claimVersion + 1;
      const next = { ...current, status: "running", currentStep: nextStep,
        claimVersion, leaseUntil: input.now + PAROL6_LEASE_MS, updatedAt: input.now };
      await txn.put("parol6Job", next);
      return { ok: true, claimed: true, claimVersion, leaseUntil: next.leaseUntil,
        currentStep: nextStep, completedSteps: next.completedSteps, state: next };
    });
    if (result.ok && result.claimed) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }

  async heartbeatParol6Job(input) {
    if (!plain(input) || !PAROL6_ID.test(input.jobId || "") ||
        !Number.isSafeInteger(input.claimVersion) || input.claimVersion < 1 ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !["jobId", "claimVersion", "now"].includes(key))) {
      return fail("INVALID_PAROL6_HEARTBEAT");
    }
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("parol6Job");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "PAROL6_JOB_NOT_FOUND" };
      if (input.now < current.updatedAt) return { ok: false, code: "STALE_LEDGER_TIMESTAMP" };
      if (current.status !== "running" || current.claimVersion !== input.claimVersion ||
          !Number.isSafeInteger(current.leaseUntil) || current.leaseUntil <= input.now) {
        return { ok: false, code: "PAROL6_LEASE_LOST" };
      }
      const next = { ...current, leaseUntil: input.now + PAROL6_LEASE_MS, updatedAt: input.now };
      await txn.put("parol6Job", next);
      return { ok: true, leaseUntil: next.leaseUntil };
    });
    return json(result, result.ok ? 200 : 409);
  }

  async recordParol6StepResult(input) {
    const allowed = ["jobId", "claimVersion", "step", "result", "now"];
    if (!plain(input) || !PAROL6_ID.test(input.jobId || "") ||
        !Number.isSafeInteger(input.claimVersion) || input.claimVersion < 1 ||
        !PAROL6_STEPS.includes(input.step) || !plain(input.result) ||
        !Number.isSafeInteger(input.now) || input.now < 0 ||
        Object.keys(input).some(key => !allowed.includes(key))) return fail("INVALID_PAROL6_STEP_RESULT");
    const value = input.result;
    const resultKeys = ["status", "summary", "evidenceRefs", "reasonCode", "artifactRef"];
    const artifact = value.artifactRef;
    const artifactValid = artifact === undefined || (plain(artifact) &&
      Object.keys(artifact).length === 4 && Object.keys(artifact).every(key =>
        ["key", "sha256", "contentType", "byteSize"].includes(key)) &&
      /^[a-f0-9]{64}$/.test(artifact.sha256 || "") &&
      artifact.key === "parol6/" + input.jobId + "/" + input.step + "/" + artifact.sha256 + ".json" &&
      artifact.contentType === "application/json" && Number.isSafeInteger(artifact.byteSize) &&
      artifact.byteSize >= 2 && artifact.byteSize <= 1_048_576);
    if (Object.keys(value).some(key => !resultKeys.includes(key)) ||
        !["passed", "needs_verification", "quarantine", "failed"].includes(value.status) ||
        (value.summary !== undefined && (typeof value.summary !== "string" || value.summary.length > 500)) ||
        (value.evidenceRefs !== undefined && (!Array.isArray(value.evidenceRefs) ||
          value.evidenceRefs.length > 30 || value.evidenceRefs.some(ref => typeof ref !== "string" || ref.length > 200))) ||
        (value.reasonCode !== undefined && (typeof value.reasonCode !== "string" || !/^[A-Z0-9_]{2,80}$/.test(value.reasonCode))) ||
        !artifactValid) {
      return fail("INVALID_PAROL6_STEP_RESULT_VALUE");
    }
    const normalized = {
      status: value.status, summary: value.summary || "",
      evidenceRefs: value.evidenceRefs || [],
      ...(value.artifactRef ? { artifactRef: value.artifactRef } : {}),
      ...(value.reasonCode ? { reasonCode: value.reasonCode } : {}),
    };
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get("parol6Job");
      if (!current || current.jobId !== input.jobId) return { ok: false, code: "PAROL6_JOB_NOT_FOUND" };
      if (input.now < current.updatedAt) return { ok: false, code: "STALE_LEDGER_TIMESTAMP" };
      if (current.status !== "running" || current.claimVersion !== input.claimVersion ||
          !Number.isSafeInteger(current.leaseUntil) || current.leaseUntil <= input.now) {
        return { ok: false, code: "PAROL6_LEASE_LOST" };
      }
      const existing = current.stepResults[input.step];
      if (existing) return JSON.stringify(existing) === JSON.stringify(normalized)
        ? { ok: true, duplicate: true, state: current }
        : { ok: false, code: "PAROL6_STEP_RESULT_CONFLICT" };
      if (current.currentStep !== input.step ||
          PAROL6_STEPS.find(step => !current.completedSteps.includes(step)) !== input.step) {
        return { ok: false, code: "PAROL6_STEP_ORDER_INVALID" };
      }
      const stepResults = { ...current.stepResults, [input.step]: normalized };
      const completedSteps = [...current.completedSteps, input.step];
      let status = "running";
      let currentStep = PAROL6_STEPS[PAROL6_STEPS.indexOf(input.step) + 1] || null;
      let outcome = null;
      if (normalized.status === "failed") {
        status = "failed"; currentStep = null;
        outcome = { code: normalized.reasonCode || "STEP_FAILED", reasonCode: normalized.reasonCode || "STEP_FAILED", summary: input.step };
      } else if (normalized.status !== "passed") {
        // Every stage is fail-closed: unresolved research, extraction, evidence,
        // rights, or review must not flow into a later stage as a success.
        status = "needs_review"; currentStep = null;
        outcome = { code: normalized.reasonCode || "REVIEW_REQUIRED", reasonCode: normalized.reasonCode || "REVIEW_REQUIRED", summary: input.step };
      } else if (completedSteps.length === PAROL6_STEPS.length) {
        status = "completed"; currentStep = null;
        outcome = { code: "WORKFLOW_COMPLETED", summary: "All five stages completed; publication is not performed." };
      }
      const next = { ...current, stepResults, completedSteps, status, currentStep,
        outcome, leaseUntil: status === "running" ? current.leaseUntil : null, updatedAt: input.now };
      await txn.put("parol6Job", next);
      return { ok: true, duplicate: false, state: next };
    });
    if (result.ok && !result.duplicate) await this.ctx.storage.setAlarm(input.now + JOB_TTL_MS);
    return json(result, result.ok ? 200 : 409);
  }

  async alarm() { await this.ctx.storage.deleteAll(); }
}