import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EvidenceJobLedger } from "../scripts/evidence-job-ledger.mjs";
import { createEvidenceJobQueue } from "../scripts/evidence-job-queue.mjs";

const jobId = "d".repeat(64);
const sha = "e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f";
async function setup(t) {
  const rootDir = await mkdtemp(join(tmpdir(), "roboscopia-evidence-queue-"));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  let now = 1_800_000_000_000;
  const ledger = await new EvidenceJobLedger({ rootDir: join(rootDir, "ledger"), now: () => now, isWorkerAlive: () => false }).initialize();
  const outputPath = join(rootDir, "report.json");
  await ledger.createJob({
    jobId, packageId: "parol6-pilot", documentSha256: sha,
    pdfPath: join(rootDir, "483727036.pdf"), outputPath, maxAttempts: 3,
    metadata: { sourceId: "src-0020" },
  });
  return { rootDir, ledger, outputPath, now: () => now, advance: (ms) => { now += ms; }, setNow: (value) => { now = value; } };
}

test("executes one queued evidence job and records verified output", async (t) => {
  const { ledger, outputPath } = await setup(t);
  let executions = 0;
  const queue = createEvidenceJobQueue({
    ledger,
    executePipeline: async ({ outputPath: path }) => {
      executions++;
      await writeFile(path, JSON.stringify({
        extractionDiagnostics: { actualPdfSha256: sha },
        rightsPreflight: { status: "APPROVED" },
        decisionAudit: { catalogMutationAllowed: false },
      }), { flag: "wx" });
    },
  });
  const result = await queue.runNext();
  assert.equal(result.status, "completed");
  assert.equal(executions, 1);
  assert.equal((await ledger.getJob(jobId)).status, "completed");
  assert.equal((await readFile(outputPath, "utf8")).length > 0, true);
  assert.equal(await queue.runNext().then((item) => item.reason), "QUEUE_EMPTY");
});

test("retries only classified transient failures and preserves attempt audit", async (t) => {
  const { ledger, advance, now } = await setup(t);
  let calls = 0;
  const queue = createEvidenceJobQueue({
    ledger, now,
    executePipeline: async () => { calls++; const error = new Error("Parser timed out"); error.code = "ETIMEDOUT"; throw error; },
  });
  const first = await queue.runNext();
  assert.equal(first.status, "retry_scheduled");
  assert.equal(first.retryDecision, "RETRY_SCHEDULED");
  advance(2000);
  const second = await queue.runNext();
  assert.equal(second.attempt, 2);
  assert.equal(second.status, "retry_scheduled");
  assert.equal(calls, 2);
  const audit = await ledger.listAuditEvents(jobId);
  assert.equal(audit.filter((event) => event.type === "ATTEMPT_STARTED").length, 2);
  assert.equal(audit.filter((event) => event.type === "ATTEMPT_FAILED").length, 2);
});

test("does not retry integrity or rights failures", async (t) => {
  const { ledger } = await setup(t);
  const queue = createEvidenceJobQueue({
    ledger, executePipeline: async () => { throw new Error("PAROL6 SHA-256 mismatch"); },
  });
  const result = await queue.runNext();
  assert.equal(result.status, "escalated");
  assert.equal(result.retryDecision, "BLOCKED");
  assert.equal((await ledger.getJob(jobId)).attemptCount, 1);
});

test("recovery finalizes a valid report without invoking the pipeline again", async (t) => {
  const { ledger, outputPath } = await setup(t);
  await ledger.claimNext();
  await writeFile(outputPath, JSON.stringify({
    extractionDiagnostics: { actualPdfSha256: sha },
    rightsPreflight: { status: "APPROVED" },
    decisionAudit: { catalogMutationAllowed: false },
  }));
  let executions = 0;
  const queue = createEvidenceJobQueue({ ledger, executePipeline: async () => { executions++; } });
  const recovered = await queue.recover();
  assert.equal(recovered[0].action, "FINALIZED_EXISTING_REPORT");
  assert.equal((await ledger.getJob(jobId)).status, "completed");
  assert.equal(executions, 0);
});

test("audit events are linked to every execution attempt", async (t) => {
  const { ledger } = await setup(t);
  const queue = createEvidenceJobQueue({ ledger, executePipeline: async () => { throw new Error("unclassified validation failure"); } });
  await queue.runNext();
  const events = await ledger.listAuditEvents(jobId);
  assert.deepEqual(events.map((event) => event.type), [
    "JOB_CREATED", "JOB_ENQUEUED", "ATTEMPT_STARTED", "ATTEMPT_FAILED", "JOB_ESCALATED",
  ]);
  assert.equal((await ledger.verifyAuditChain()).valid, true);
});

test("queue drain waits for a scheduled transient retry and then completes", async (t) => {
  const { ledger, outputPath, now, setNow } = await setup(t);
  let current = now();
  let executions = 0;
  const queue = createEvidenceJobQueue({
    ledger, now: () => current,
    sleep: async (ms) => { current += ms; setNow(current); },
    executePipeline: async ({ outputPath: path }) => {
      executions++;
      if (executions === 1) { const error = new Error("temporary parser timeout"); error.code = "ETIMEDOUT"; throw error; }
      await writeFile(path, JSON.stringify({
        extractionDiagnostics: { actualPdfSha256: sha },
        rightsPreflight: { status: "APPROVED" },
        decisionAudit: { catalogMutationAllowed: false },
      }), { flag: "wx" });
    },
  });
  const drained = await queue.runUntilIdle({ maxExecutions: 4, waitForRetries: true });
  assert.equal(drained.executions, 2);
  assert.equal(drained.results[0].status, "retry_scheduled");
  assert.equal(drained.results[1].status, "completed");
  assert.equal(executions, 2);
  assert.equal((await ledger.getJob(jobId)).status, "completed");
  assert.equal((await readFile(outputPath, "utf8")).length > 0, true);
});
