import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createParol6JobId, EvidenceJobLedger } from "../scripts/evidence-job-ledger.mjs";

const sha = "e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f";
async function setup(t) {
  const rootDir = await mkdtemp(join(tmpdir(), "roboscopia-evidence-ledger-"));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  let now = 1_800_000_000_000;
  const ledger = await new EvidenceJobLedger({ rootDir, now: () => now, isWorkerAlive: () => false }).initialize();
  return { rootDir, ledger, advance(ms) { now += ms; }, now: () => now };
}
function job(jobId = "a".repeat(64)) {
  return { jobId, packageId: "source-robotics-parol6-manual-release1-2026-a", documentSha256: sha,
    pdfPath: "/tmp/483727036.pdf", outputPath: "/tmp/parol6-report.json", maxAttempts: 3 };
}

test("deterministic PAROL6 job identity binds package, document hash and pipeline version", () => {
  const a = createParol6JobId({ packageId: "package-a", documentSha256: sha });
  assert.equal(a, createParol6JobId({ packageId: "package-a", documentSha256: sha }));
  assert.notEqual(a, createParol6JobId({ packageId: "package-b", documentSha256: sha }));
  assert.match(a, /^[a-f0-9]{64}$/);
});

test("job creation and enqueue are idempotent and reject changed identity", async (t) => {
  const { ledger } = await setup(t);
  const first = await ledger.createJob(job());
  const duplicate = await ledger.createJob(job());
  assert.equal(first.created, true);
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.state.status, "queued");
  await assert.rejects(() => ledger.createJob({ ...job(), pdfPath: "/tmp/other.pdf" }), /IDENTITY_CONFLICT/);
});

test("claims one queued job and appends a distinct attempt event", async (t) => {
  const { ledger } = await setup(t);
  await ledger.createJob(job());
  const claim = await ledger.claimNext();
  assert.equal(claim.attempt, 1);
  assert.equal(claim.state.status, "running");
  assert.equal(claim.state.activeAttempt, 1);
  const events = await ledger.listAuditEvents(job().jobId);
  assert.deepEqual(events.map((event) => event.type), ["JOB_CREATED", "JOB_ENQUEUED", "ATTEMPT_STARTED"]);
});

test("a completed job cannot be claimed or executed a second time", async (t) => {
  const { ledger } = await setup(t);
  await ledger.createJob(job());
  const claim = await ledger.claimNext();
  await ledger.completeAttempt(job().jobId, claim.attempt, {
    reportPath: "/tmp/report.json", reportSha256: "b".repeat(64),
  });
  assert.equal(await ledger.claimNext(), null);
  assert.equal((await ledger.getJob(job().jobId)).status, "completed");
});

test("retry is delayed, bounded and recorded in the append-only audit chain", async (t) => {
  const { ledger, advance, now } = await setup(t);
  await ledger.createJob(job());
  const claim = await ledger.claimNext();
  const retryDecision = { decision: "RETRY_SCHEDULED", reason: "TRANSIENT_FAILURE_WITHIN_RETRY_BUDGET",
    nextAttemptAt: now() + 2000, retryKey: "c".repeat(32) };
  await ledger.failAttempt(job().jobId, claim.attempt, { failureCode: "PARSER_TIMEOUT", retryDecision });
  assert.equal(await ledger.claimNext(), null);
  advance(2001);
  const retry = await ledger.claimNext();
  assert.equal(retry.attempt, 2);
  assert.equal(retry.state.status, "running");
  const audit = await ledger.listAuditEvents(job().jobId);
  assert.ok(audit.some((event) => event.type === "RETRY_SCHEDULED"));
  assert.equal((await ledger.verifyAuditChain()).valid, true);
});

test("recovery finalizes a valid report instead of rerunning the pipeline", async (t) => {
  const { ledger, rootDir } = await setup(t);
  await ledger.createJob({ ...job(), outputPath: join(rootDir, "report.json") });
  const claim = await ledger.claimNext();
  const processing = join(rootDir, "processing", job().jobId + ".json");
  await mkdir(join(rootDir, "processing"), { recursive: true });
  await writeFile(join(rootDir, "report.json"), JSON.stringify({ marker: "complete" }));
  const recovered = await ledger.recoverInterrupted({ reportValidator: async (path) => path.endsWith("report.json") });
  assert.equal(recovered[0].action, "FINALIZED_EXISTING_REPORT");
  assert.equal((await ledger.getJob(job().jobId)).status, "completed");
  assert.equal((await ledger.listAuditEvents(job().jobId)).filter((event) => event.type === "ATTEMPT_SUCCEEDED").length, 1);
});

test("recovery schedules safe replay when the read-only pipeline was interrupted before output", async (t) => {
  const { ledger } = await setup(t);
  await ledger.createJob(job());
  await ledger.claimNext();
  const recovered = await ledger.recoverInterrupted();
  assert.equal(recovered[0].action, "RETRY_SCHEDULED");
  assert.equal((await ledger.getJob(job().jobId)).status, "retry_scheduled");
});

test("audit hash chain detects tampering", async (t) => {
  const { ledger } = await setup(t);
  await ledger.createJob(job());
  const path = join(ledger.rootDir, "events.jsonl");
  const raw = await readFile(path, "utf8");
  await writeFile(path, raw.replace("JOB_ENQUEUED", "JOB_REPLAYED"));
  await assert.rejects(() => ledger.verifyAuditChain(), /CHAIN_INVALID/);
});

test("recovery restores a missing pending queue entry without creating a second job", async (t) => {
  const { ledger, rootDir } = await setup(t);
  await ledger.createJob(job());
  await rm(join(rootDir, "queue", job().jobId + ".json"), { force: true });
  const recovered = await ledger.recoverInterrupted();
  assert.equal(recovered[0].action, "RESTORED_MISSING_QUEUE_ENTRY");
  const claim = await ledger.claimNext();
  assert.equal(claim.attempt, 1);
  assert.equal((await ledger.listAuditEvents(job().jobId)).filter((event) => event.type === "JOB_CREATED").length, 1);
});

test("recovery restores a missing delayed retry from its durable audit event", async (t) => {
  const { ledger, rootDir, now } = await setup(t);
  await ledger.createJob(job());
  const claim = await ledger.claimNext();
  await ledger.failAttempt(job().jobId, claim.attempt, {
    failureCode: "PARSER_TIMEOUT",
    retryDecision: { decision: "RETRY_SCHEDULED", reason: "TRANSIENT_FAILURE_WITHIN_RETRY_BUDGET",
      nextAttemptAt: now() + 5000, retryKey: "d".repeat(32) },
  });
  await rm(join(rootDir, "delayed", job().jobId + ".json"), { force: true });
  const recovered = await ledger.recoverInterrupted();
  assert.equal(recovered[0].action, "RESTORED_MISSING_DELAYED_RETRY");
  assert.equal((await ledger.getJob(job().jobId)).status, "retry_scheduled");
});

test("recovery returns a claimed queue file when the worker crashed before attempt logging", async (t) => {
  const { ledger, rootDir } = await setup(t);
  await ledger.createJob(job());
  await rm(join(rootDir, "queue", job().jobId + ".json"));
  await writeFile(join(rootDir, "processing", job().jobId + ".json"), JSON.stringify({ jobId: job().jobId }));
  const recovered = await ledger.recoverInterrupted();
  assert.equal(recovered[0].action, "RESTORED_CLAIM_WITHOUT_ATTEMPT_EVENT");
  const claim = await ledger.claimNext();
  assert.equal(claim.attempt, 1);
});

test("recovery completes retry scheduling after failure event was appended but worker crashed", async (t) => {
  const { ledger, rootDir, now } = await setup(t);
  await ledger.createJob(job());
  const claim = await ledger.claimNext();
  await ledger.appendEventUnlocked("ATTEMPT_FAILED", job().jobId, {
    attempt: claim.attempt, failureCode: "PARSER_TIMEOUT",
    retryDecision: { decision: "RETRY_SCHEDULED", reason: "TRANSIENT_FAILURE_WITHIN_RETRY_BUDGET",
      nextAttemptAt: now() + 4000, retryKey: "e".repeat(32) },
  });
  const recovered = await ledger.recoverInterrupted();
  assert.equal(recovered[0].action, "RESTORED_RETRY_AFTER_INTERRUPTED_FAILURE_WRITE");
  assert.equal((await ledger.getJob(job().jobId)).status, "retry_scheduled");
  assert.equal((await readFile(join(rootDir, "delayed", job().jobId + ".json"), "utf8")).includes(String(now() + 4000)), true);
});

test("recovery restores a queue event when queue file exists but enqueue append was interrupted", async (t) => {
  const { ledger, rootDir } = await setup(t);
  await ledger.createJob(job());
  const path = join(rootDir, "events.jsonl");
  const events = (await readFile(path, "utf8")).trimEnd().split("\n");
  await writeFile(path, events[0] + "\n");
  const recovered = await ledger.recoverInterrupted();
  assert.equal(recovered[0].action, "RESTORED_INITIAL_ENQUEUE_EVENT");
  assert.equal((await ledger.getJob(job().jobId)).status, "queued");
  assert.deepEqual((await ledger.listAuditEvents(job().jobId)).map((event) => event.type), ["JOB_CREATED", "JOB_ENQUEUED"]);
});

test("recovery does not replay a job while its worker process is still alive", async (t) => {
  const rootDir = await mkdtemp(join(tmpdir(), "roboscopia-live-worker-"));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  const ledger = await new EvidenceJobLedger({ rootDir, now: () => 1_800_000_000_000, isWorkerAlive: () => true }).initialize();
  await ledger.createJob(job());
  await ledger.claimNext();
  const recovered = await ledger.recoverInterrupted();
  assert.equal(recovered[0].action, "ACTIVE_WORKER_STILL_RUNNING");
  assert.equal((await ledger.getJob(job().jobId)).status, "running");
});

test("concurrent workers claim distinct jobs without double-claiming one job", async (t) => {
  const { ledger } = await setup(t);
  await ledger.createJob(job("a".repeat(64)));
  await ledger.createJob(job("b".repeat(64)));
  const [first, second] = await Promise.all([ledger.claimNext(), ledger.claimNext()]);
  assert.ok(first && second);
  assert.notEqual(first.state.jobId, second.state.jobId);
  assert.equal(first.attempt, 1);
  assert.equal(second.attempt, 1);
  assert.equal((await ledger.listJobs()).filter((item) => item.status === "running").length, 2);
});
