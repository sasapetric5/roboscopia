import { createHash } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, stat, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const JOB_ID = /^[a-f0-9]{64}$/;
const HASH = /^[a-f0-9]{64}$/;
const EVENT_TYPES = new Set([
  "JOB_CREATED", "JOB_ENQUEUED", "ATTEMPT_STARTED", "ATTEMPT_SUCCEEDED",
  "ATTEMPT_FAILED", "ATTEMPT_INTERRUPTED", "RETRY_SCHEDULED",
  "JOB_ESCALATED", "JOB_RECOVERED",
]);
const safeJson = (value) => JSON.stringify(value);
const validTime = (value) => Number.isSafeInteger(value) && value >= 0;

export function createParol6JobId({ packageId, documentSha256, pipelineVersion = "1.0.0" } = {}) {
  if (typeof packageId !== "string" || !packageId.trim() || !HASH.test(documentSha256 || "") ||
      typeof pipelineVersion !== "string" || !pipelineVersion.trim()) {
    throw new TypeError("Invalid deterministic PAROL6 job identity.");
  }
  return sha([packageId, documentSha256.toLowerCase(), pipelineVersion].join("|"));
}

export class EvidenceJobLedger {
  constructor({ rootDir, now = () => Date.now(), lockTimeoutMs = 15_000, isWorkerAlive } = {}) {
    if (typeof rootDir !== "string" || !rootDir.trim()) throw new TypeError("EVIDENCE_LEDGER_ROOT_REQUIRED");
    this.rootDir = resolve(rootDir);
    this.now = now;
    this.lockTimeoutMs = lockTimeoutMs;
    this.isWorkerAlive = isWorkerAlive ?? ((pid) => {
      if (!Number.isSafeInteger(pid) || pid < 1) return false;
      try { process.kill(pid, 0); return true; }
      catch (error) { return error.code !== "ESRCH"; }
    });
    this.eventsPath = join(this.rootDir, "events.jsonl");
    this.queueDir = join(this.rootDir, "queue");
    this.delayedDir = join(this.rootDir, "delayed");
    this.processingDir = join(this.rootDir, "processing");
    this.lockPath = join(this.rootDir, ".ledger.lock");
  }

  async initialize() {
    await Promise.all([
      mkdir(this.rootDir, { recursive: true, mode: 0o700 }),
      mkdir(this.queueDir, { recursive: true, mode: 0o700 }),
      mkdir(this.delayedDir, { recursive: true, mode: 0o700 }),
      mkdir(this.processingDir, { recursive: true, mode: 0o700 }),
    ]);
    await this.verifyAuditChain();
    return this;
  }

  async withLock(fn) {
    const started = Date.now();
    let handle;
    while (!handle) {
      try {
        handle = await open(this.lockPath, "wx", 0o600);
        await handle.writeFile(safeJson({ pid: process.pid, acquiredAt: this.now() }));
        await handle.sync();
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        try {
          const [raw, info] = await Promise.all([readFile(this.lockPath, "utf8"), stat(this.lockPath)]);
          const owner = JSON.parse(raw);
          let alive = true;
          if (Number.isSafeInteger(owner.pid)) {
            try { process.kill(owner.pid, 0); } catch (probe) { if (probe.code === "ESRCH") alive = false; }
          }
          if (!alive && Date.now() - info.mtimeMs > 1000) {
            await unlink(this.lockPath).catch(() => {});
            continue;
          }
        } catch (probe) {
          if (probe.code === "ENOENT") continue;
        }
        if (Date.now() - started > this.lockTimeoutMs) throw new Error("EVIDENCE_LEDGER_LOCK_TIMEOUT");
        await delay(20);
      }
    }
    try { return await fn(); }
    finally {
      await handle.close();
      await unlink(this.lockPath).catch(() => {});
    }
  }

  async readEventsUnlocked() {
    let raw;
    try { raw = await readFile(this.eventsPath, "utf8"); }
    catch (error) { if (error.code === "ENOENT") return []; throw error; }
    if (!raw) return [];
    const lines = raw.split("\n").filter(Boolean);
    const events = [];
    let previousHash = "0".repeat(64);
    for (let index = 0; index < lines.length; index++) {
      let event;
      try { event = JSON.parse(lines[index]); } catch { throw new Error("EVIDENCE_AUDIT_CORRUPT_JSON"); }
      const { hash, ...payload } = event;
      if (event.sequence !== index + 1 || event.previousHash !== previousHash ||
          !HASH.test(hash || "") || sha(safeJson(payload)) !== hash) {
        throw new Error("EVIDENCE_AUDIT_CHAIN_INVALID");
      }
      previousHash = hash;
      events.push(event);
    }
    return events;
  }

  async appendEventUnlocked(type, jobId, data = {}) {
    if (!EVENT_TYPES.has(type) || !JOB_ID.test(jobId || "")) throw new TypeError("INVALID_EVIDENCE_AUDIT_EVENT");
    const events = await this.readEventsUnlocked();
    const previousHash = events.at(-1)?.hash ?? "0".repeat(64);
    const payload = {
      sequence: events.length + 1, eventId: sha([jobId, type, String(events.length + 1), safeJson(data)].join("|")),
      type, jobId, occurredAt: this.now(), data, previousHash,
    };
    const event = { ...payload, hash: sha(safeJson(payload)) };
    const file = await open(this.eventsPath, "a", 0o600);
    try { await file.writeFile(safeJson(event) + "\n"); await file.sync(); }
    finally { await file.close(); }
    return event;
  }

  async verifyAuditChain() {
    return this.withLock(async () => {
      const events = await this.readEventsUnlocked();
      return { valid: true, eventCount: events.length, headHash: events.at(-1)?.hash ?? "0".repeat(64) };
    });
  }

  async stateUnlocked(jobId) {
    const events = await this.readEventsUnlocked();
    const related = events.filter((event) => event.jobId === jobId);
    if (!related.length) return null;
    const created = related.find((event) => event.type === "JOB_CREATED");
    if (!created) throw new Error("EVIDENCE_JOB_CREATION_EVENT_MISSING");
    const state = { ...created.data, jobId, status: "created", attemptCount: 0, activeAttempt: null, nextAttemptAt: null };
    for (const event of related) {
      switch (event.type) {
        case "JOB_ENQUEUED": state.status = "queued"; state.nextAttemptAt = null; break;
        case "ATTEMPT_STARTED": state.status = "running"; state.attemptCount = Math.max(state.attemptCount, event.data.attempt); state.activeAttempt = event.data.attempt; break;
        case "ATTEMPT_SUCCEEDED": state.status = "completed"; state.activeAttempt = null; state.completedAt = event.occurredAt; state.reportPath = event.data.reportPath; state.reportSha256 = event.data.reportSha256; break;
        case "ATTEMPT_FAILED": state.status = "failed"; state.activeAttempt = null; state.lastErrorCode = event.data.failureCode; break;
        case "ATTEMPT_INTERRUPTED": state.status = "interrupted"; state.activeAttempt = null; state.lastErrorCode = "WORKER_INTERRUPTED"; break;
        case "RETRY_SCHEDULED": state.status = "retry_scheduled"; state.nextAttemptAt = event.data.nextAttemptAt; break;
        case "JOB_ESCALATED": state.status = "escalated"; state.activeAttempt = null; state.escalationReason = event.data.reason; break;
        case "JOB_RECOVERED": state.status = "recovered"; state.activeAttempt = null; break;
      }
    }
    return state;
  }

  async createJob({ jobId, packageId, documentSha256, pdfPath, outputPath, maxAttempts = 4, metadata = {} } = {}) {
    if (!JOB_ID.test(jobId || "") || typeof packageId !== "string" || !packageId.trim() ||
        !HASH.test(documentSha256 || "") || typeof pdfPath !== "string" || !pdfPath.trim() ||
        typeof outputPath !== "string" || !outputPath.trim() ||
        !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 8 ||
        !metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
      throw new TypeError("INVALID_EVIDENCE_JOB");
    }
    return this.withLock(async () => {
      const existing = await this.stateUnlocked(jobId);
      const identity = { packageId, documentSha256: documentSha256.toLowerCase(), pdfPath: resolve(pdfPath), outputPath: resolve(outputPath), maxAttempts, metadata };
      if (existing) {
        const same = ["packageId", "documentSha256", "pdfPath", "outputPath", "maxAttempts"]
          .every((key) => existing[key] === identity[key]);
        if (!same) throw new Error("EVIDENCE_JOB_IDENTITY_CONFLICT");
        return { created: false, state: existing };
      }
      await this.appendEventUnlocked("JOB_CREATED", jobId, identity);
      await this.writeQueueFileUnlocked(this.queueDir, jobId);
      await this.appendEventUnlocked("JOB_ENQUEUED", jobId, { queue: "pending" });
      return { created: true, state: await this.stateUnlocked(jobId) };
    });
  }

  async writeQueueFileUnlocked(directory, jobId, nextAttemptAt = null) {
    const target = join(directory, jobId + ".json");
    const file = await open(target, "wx", 0o600).catch((error) => {
      if (error.code === "EEXIST") return null;
      throw error;
    });
    if (!file) return false;
    try { await file.writeFile(safeJson({ jobId, nextAttemptAt }) + "\n"); await file.sync(); }
    finally { await file.close(); }
    return true;
  }

  async claimNext() {
    return this.withLock(async () => {
      const now = this.now();
      for (const name of (await readdir(this.delayedDir)).filter((item) => item.endsWith(".json")).sort()) {
        const path = join(this.delayedDir, name);
        const item = JSON.parse(await readFile(path, "utf8"));
        if (item.nextAttemptAt <= now) {
          await rename(path, join(this.queueDir, name));
          await this.appendEventUnlocked("JOB_ENQUEUED", item.jobId, { queue: "pending", recoveredFromDelay: true });
        }
      }
      const names = (await readdir(this.queueDir)).filter((item) => item.endsWith(".json")).sort();
      for (const name of names) {
        const jobId = name.slice(0, -5);
        const state = await this.stateUnlocked(jobId);
        if (!state || state.status === "completed" || state.status === "escalated") {
          await unlink(join(this.queueDir, name)).catch(() => {});
          continue;
        }
        const processing = join(this.processingDir, name);
        try { await rename(join(this.queueDir, name), processing); }
        catch (error) { if (error.code === "ENOENT") continue; throw error; }
        const attempt = state.attemptCount + 1;
        await this.appendEventUnlocked("ATTEMPT_STARTED", jobId, { attempt, processingFile: processing, workerPid: process.pid, startedAt: this.now() });
        return { state: await this.stateUnlocked(jobId), attempt };
      }
      return null;
    });
  }

  async completeAttempt(jobId, attempt, { reportPath, reportSha256 } = {}) {
    if (!JOB_ID.test(jobId || "") || !Number.isSafeInteger(attempt) || attempt < 1 ||
        typeof reportPath !== "string" || !reportPath.trim() || !HASH.test(reportSha256 || "")) {
      throw new TypeError("INVALID_EVIDENCE_ATTEMPT_RESULT");
    }
    return this.withLock(async () => {
      const state = await this.stateUnlocked(jobId);
      if (!state || state.status !== "running" || state.activeAttempt !== attempt) throw new Error("EVIDENCE_ATTEMPT_NOT_ACTIVE");
      await this.appendEventUnlocked("ATTEMPT_SUCCEEDED", jobId, { attempt, reportPath: resolve(reportPath), reportSha256 });
      await unlink(join(this.processingDir, jobId + ".json")).catch(() => {});
      return this.stateUnlocked(jobId);
    });
  }

  async failAttempt(jobId, attempt, { failureCode, retryDecision } = {}) {
    if (!JOB_ID.test(jobId || "") || !Number.isSafeInteger(attempt) || attempt < 1 ||
        typeof failureCode !== "string" || !/^[A-Z][A-Z0-9_]{1,79}$/.test(failureCode) ||
        !retryDecision || typeof retryDecision !== "object") throw new TypeError("INVALID_EVIDENCE_ATTEMPT_FAILURE");
    return this.withLock(async () => {
      const state = await this.stateUnlocked(jobId);
      if (!state || state.status !== "running" || state.activeAttempt !== attempt) throw new Error("EVIDENCE_ATTEMPT_NOT_ACTIVE");
      await this.appendEventUnlocked("ATTEMPT_FAILED", jobId, { attempt, failureCode, retryDecision });
      await unlink(join(this.processingDir, jobId + ".json")).catch(() => {});
      if (retryDecision.decision === "RETRY_SCHEDULED" && validTime(retryDecision.nextAttemptAt)) {
        await this.writeQueueFileUnlocked(this.delayedDir, jobId, retryDecision.nextAttemptAt);
        await this.appendEventUnlocked("RETRY_SCHEDULED", jobId, { attempt, nextAttemptAt: retryDecision.nextAttemptAt, retryKey: retryDecision.retryKey });
      } else {
        await this.appendEventUnlocked("JOB_ESCALATED", jobId, { reason: retryDecision.reason || "RETRY_NOT_ALLOWED", failureCode });
      }
      return this.stateUnlocked(jobId);
    });
  }

  async recoverInterrupted({ reportValidator } = {}) {
    return this.withLock(async () => {
      const recovered = [];
      const allEvents = await this.readEventsUnlocked();
      const jobIds = [...new Set(allEvents.filter((event) => event.type === "JOB_CREATED").map((event) => event.jobId))];
      const files = async (directory) => new Set((await readdir(directory)).filter((name) => name.endsWith(".json")));
      let pending = await files(this.queueDir);
      let delayed = await files(this.delayedDir);
      let processing = await files(this.processingDir);

      // Reconcile crashes between an append-only event and its queue-file write.
      for (const jobId of jobIds) {
        const state = await this.stateUnlocked(jobId);
        const name = jobId + ".json";
        if (state.status === "created" && pending.has(name)) {
          await this.appendEventUnlocked("JOB_ENQUEUED", jobId, { queue: "pending", recoveredMissingInitialEnqueueEvent: true });
          recovered.push({ jobId, action: "RESTORED_INITIAL_ENQUEUE_EVENT" });
        } else if (state.status === "created" && !delayed.has(name) && !processing.has(name)) {
          await this.writeQueueFileUnlocked(this.queueDir, jobId);
          await this.appendEventUnlocked("JOB_ENQUEUED", jobId, { queue: "pending", recoveredFromIncompleteCreate: true });
          recovered.push({ jobId, action: "RESTORED_INITIAL_QUEUE_ENTRY" });
          pending.add(name);
        } else if (state.status === "retry_scheduled" && pending.has(name)) {
          await this.appendEventUnlocked("JOB_ENQUEUED", jobId, { queue: "pending", recoveredMissingRetryDeliveryEvent: true });
          recovered.push({ jobId, action: "RESTORED_RETRY_DELIVERY_EVENT" });
        } else if (state.status === "failed" && delayed.has(name)) {
          const jobEvents = allEvents.filter((event) => event.jobId === jobId);
          const failure = [...jobEvents].reverse().find((event) => event.type === "ATTEMPT_FAILED");
          const decision = failure?.data?.retryDecision;
          if (decision?.decision === "RETRY_SCHEDULED" && validTime(decision.nextAttemptAt)) {
            await this.appendEventUnlocked("RETRY_SCHEDULED", jobId, {
              attempt: failure.data.attempt, nextAttemptAt: decision.nextAttemptAt,
              retryKey: decision.retryKey, recoveredMissingRetryEvent: true,
            });
            recovered.push({ jobId, action: "RESTORED_RETRY_EVENT" });
          }
        } else if (state.status === "queued" && !pending.has(name) && !delayed.has(name) && !processing.has(name)) {
          await this.writeQueueFileUnlocked(this.queueDir, jobId);
          await this.appendEventUnlocked("JOB_ENQUEUED", jobId, { queue: "pending", recoveredMissingQueueEntry: true });
          recovered.push({ jobId, action: "RESTORED_MISSING_QUEUE_ENTRY" });
          pending.add(name);
        } else if (state.status === "retry_scheduled" && !pending.has(name) && !delayed.has(name) && !processing.has(name)) {
          const retryEvent = [...allEvents].reverse().find((event) => event.jobId === jobId && event.type === "RETRY_SCHEDULED");
          if (retryEvent && validTime(retryEvent.data.nextAttemptAt)) {
            await this.writeQueueFileUnlocked(this.delayedDir, jobId, retryEvent.data.nextAttemptAt);
            recovered.push({ jobId, action: "RESTORED_MISSING_DELAYED_RETRY" });
            delayed.add(name);
          }
        } else if (state.status === "failed" && !pending.has(name) && !delayed.has(name) && !processing.has(name)) {
          const jobEvents = allEvents.filter((event) => event.jobId === jobId);
          const failure = [...jobEvents].reverse().find((event) => event.type === "ATTEMPT_FAILED");
          const decision = failure?.data?.retryDecision;
          if (decision?.decision === "RETRY_SCHEDULED" && validTime(decision.nextAttemptAt)) {
            await this.writeQueueFileUnlocked(this.delayedDir, jobId, decision.nextAttemptAt);
            await this.appendEventUnlocked("RETRY_SCHEDULED", jobId, {
              attempt: failure.data.attempt, nextAttemptAt: decision.nextAttemptAt,
              retryKey: decision.retryKey, recoveredFromIncompleteSchedule: true,
            });
            recovered.push({ jobId, action: "RESTORED_RETRY_SCHEDULE" });
            delayed.add(name);
          } else {
            await this.appendEventUnlocked("JOB_ESCALATED", jobId, {
              reason: decision?.reason || "FAILED_JOB_WITHOUT_RECOVERY_PLAN",
              failureCode: failure?.data?.failureCode || "UNKNOWN_FAILURE",
            });
            recovered.push({ jobId, action: "ESCALATED_INCOMPLETE_FAILURE" });
          }
        }
      }

      for (const name of (await readdir(this.processingDir)).filter((item) => item.endsWith(".json")).sort()) {
        const jobId = name.slice(0, -5);
        const state = await this.stateUnlocked(jobId);
        if (!state) { await unlink(join(this.processingDir, name)).catch(() => {}); continue; }
        if (state.status === "queued") {
          const target = join(this.queueDir, name);
          try { await rename(join(this.processingDir, name), target); }
          catch (error) { if (error.code !== "EEXIST") throw error; }
          recovered.push({ jobId, action: "RESTORED_CLAIM_WITHOUT_ATTEMPT_EVENT" });
          continue;
        }
        if (state.status === "retry_scheduled") {
          await unlink(join(this.processingDir, name)).catch(() => {});
          await this.writeQueueFileUnlocked(this.delayedDir, jobId, state.nextAttemptAt);
          recovered.push({ jobId, action: "RESTORED_DELAYED_CLAIM_WITHOUT_ATTEMPT_EVENT" });
          continue;
        }
        if (state.status === "failed") {
          const jobEvents = allEvents.filter((event) => event.jobId === jobId);
          const failure = [...jobEvents].reverse().find((event) => event.type === "ATTEMPT_FAILED");
          const decision = failure?.data?.retryDecision;
          await unlink(join(this.processingDir, name)).catch(() => {});
          if (decision?.decision === "RETRY_SCHEDULED" && validTime(decision.nextAttemptAt)) {
            await this.writeQueueFileUnlocked(this.delayedDir, jobId, decision.nextAttemptAt);
            await this.appendEventUnlocked("RETRY_SCHEDULED", jobId, {
              attempt: failure.data.attempt, nextAttemptAt: decision.nextAttemptAt,
              retryKey: decision.retryKey, recoveredFromInterruptedFailureWrite: true,
            });
            recovered.push({ jobId, action: "RESTORED_RETRY_AFTER_INTERRUPTED_FAILURE_WRITE" });
          } else {
            await this.appendEventUnlocked("JOB_ESCALATED", jobId, {
              reason: decision?.reason || "FAILED_JOB_WITHOUT_RECOVERY_PLAN",
              failureCode: failure?.data?.failureCode || "UNKNOWN_FAILURE",
            });
            recovered.push({ jobId, action: "ESCALATED_INTERRUPTED_FAILURE_WRITE" });
          }
          continue;
        }
        if (state.status === "completed" || state.status === "escalated") {
          await unlink(join(this.processingDir, name)).catch(() => {});
          recovered.push({ jobId, action: "REMOVED_STALE_TERMINAL_QUEUE_FILE" });
          continue;
        }
        if (state.status !== "running" || !state.activeAttempt) continue;
        const jobEvents = allEvents.filter((event) => event.jobId === jobId);
        const activeStart = [...jobEvents].reverse().find((event) =>
          event.type === "ATTEMPT_STARTED" && event.data.attempt === state.activeAttempt
        );
        if (activeStart?.data?.workerPid && this.isWorkerAlive(activeStart.data.workerPid)) {
          recovered.push({ jobId, action: "ACTIVE_WORKER_STILL_RUNNING", workerPid: activeStart.data.workerPid });
          continue;
        }
        let validReport = false;
        if (typeof reportValidator === "function" && state.outputPath) {
          try { validReport = await reportValidator(state.outputPath, state); } catch { validReport = false; }
        }
        if (validReport) {
          const bytes = await readFile(state.outputPath);
          await this.appendEventUnlocked("ATTEMPT_SUCCEEDED", jobId, {
            attempt: state.activeAttempt, reportPath: state.outputPath, reportSha256: sha(bytes),
            recoveredAfterReportWrite: true,
          });
          await unlink(join(this.processingDir, name)).catch(() => {});
          recovered.push({ jobId, action: "FINALIZED_EXISTING_REPORT" });
          continue;
        }
        const attempt = state.activeAttempt;
        await this.appendEventUnlocked("ATTEMPT_INTERRUPTED", jobId, { attempt, safeToReplay: true });
        await unlink(join(this.processingDir, name)).catch(() => {});
        if (attempt < state.maxAttempts) {
          const nextAttemptAt = this.now() + Math.min(1000 * (2 ** (attempt - 1)), 60_000);
          await this.writeQueueFileUnlocked(this.delayedDir, jobId, nextAttemptAt);
          await this.appendEventUnlocked("RETRY_SCHEDULED", jobId, {
            attempt, nextAttemptAt, retryKey: sha(jobId + "|" + (attempt + 1) + "|WORKER_INTERRUPTED"),
          });
          recovered.push({ jobId, action: "RETRY_SCHEDULED", nextAttemptAt });
        } else {
          await this.appendEventUnlocked("JOB_ESCALATED", jobId, { reason: "RETRY_LIMIT_EXHAUSTED", failureCode: "WORKER_INTERRUPTED" });
          recovered.push({ jobId, action: "ESCALATED" });
        }
      }
      return recovered;
    });
  }

  async getJob(jobId) {
    if (!JOB_ID.test(jobId || "")) throw new TypeError("INVALID_EVIDENCE_JOB_ID");
    return this.withLock(() => this.stateUnlocked(jobId));
  }

  async listJobs() {
    return this.withLock(async () => {
      const events = await this.readEventsUnlocked();
      const jobIds = [...new Set(events.filter((event) => event.type === "JOB_CREATED").map((event) => event.jobId))];
      const jobs = [];
      for (const jobId of jobIds) jobs.push(await this.stateUnlocked(jobId));
      return jobs;
    });
  }

  async listAuditEvents(jobId = null) {
    return this.withLock(async () => (await this.readEventsUnlocked()).filter((event) => !jobId || event.jobId === jobId));
  }
}
