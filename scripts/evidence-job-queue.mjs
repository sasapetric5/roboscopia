import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { planEvidenceRetry } from "./evidence-remediation-engine.mjs";
import { createParol6JobId, EvidenceJobLedger } from "./evidence-job-ledger.mjs";
import { runLocalParol6Pipeline } from "./run-parol6-evidence-pipeline.mjs";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const PACKAGE_PATH = "data/evidence-packages/source-robotics-parol6-release1-2026-a.json";

function classifyFailure(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "");
  if (code === "ETIMEDOUT" || /timed out/i.test(message)) return "PARSER_TIMEOUT";
  if (code === "ENOENT" && /pdftotext/i.test(message)) return "PARSER_UNAVAILABLE";
  if (/RIGHTS.*BLOCK|Rights Decision Engine/i.test(message)) return "RIGHTS_SCOPE_DENIED";
  if (/SHA-256|document hash/i.test(message)) return "DOCUMENT_HASH_MISMATCH";
  if (/SOURCE.*IDENTITY|source identity/i.test(message)) return "SOURCE_IDENTITY_MISMATCH";
  if (/coverage incomplete|matching evidence/i.test(message)) return "AMBIGUOUS_MATCH";
  return "EVIDENCE_PIPELINE_VALIDATION_FAILED";
}

export async function enqueueParol6EvidenceJob({
  pdfPath, ledgerRoot, outputDir = "artifacts/parol6", maxAttempts = 3,
  packagePath = PACKAGE_PATH, now = () => Date.now(),
} = {}) {
  if (typeof pdfPath !== "string" || !pdfPath.trim()) throw new TypeError("PAROL6_PDF_PATH_REQUIRED");
  const evidencePackage = JSON.parse(await readFile(resolve(packagePath), "utf8"));
  const jobId = createParol6JobId({
    packageId: evidencePackage.id, documentSha256: evidencePackage.document.sha256,
    pipelineVersion: "parol6-evidence-pipeline-1.0.0",
  });
  const destination = resolve(outputDir);
  await mkdir(destination, { recursive: true, mode: 0o700 });
  const ledger = await new EvidenceJobLedger({ rootDir: ledgerRoot, now }).initialize();
  const result = await ledger.createJob({
    jobId, packageId: evidencePackage.id,
    documentSha256: evidencePackage.document.sha256,
    pdfPath: resolve(pdfPath), outputPath: join(destination, jobId + ".json"),
    maxAttempts,
    metadata: {
      sourceId: evidencePackage.document.sourceId,
      documentRevision: evidencePackage.document.revision,
      documentPageCount: evidencePackage.document.pageCount,
      packagePath: resolve(packagePath),
    },
  });
  return { ...result, jobId, ledgerRoot: resolve(ledgerRoot) };
}

export function createEvidenceJobQueue({
  ledger, executePipeline = runLocalParol6Pipeline, now = () => Date.now(), sleep = delay,
} = {}) {
  if (!ledger || typeof ledger.claimNext !== "function" || typeof executePipeline !== "function") {
    throw new TypeError("EVIDENCE_JOB_QUEUE_DEPENDENCIES_REQUIRED");
  }

  async function recover() {
    return ledger.recoverInterrupted({
      reportValidator: async (path, state) => {
        const report = JSON.parse(await readFile(path, "utf8"));
        return report?.extractionDiagnostics?.actualPdfSha256 === state.documentSha256 &&
          report?.rightsPreflight?.status === "APPROVED" &&
          report?.decisionAudit?.catalogMutationAllowed === false;
      },
    });
  }

  async function runNext() {
    const claim = await ledger.claimNext();
    if (!claim) return { executed: false, reason: "QUEUE_EMPTY" };
    const { state, attempt } = claim;
    try {
      await executePipeline({ pdfPath: state.pdfPath, outputPath: state.outputPath });
      const bytes = await readFile(state.outputPath);
      const report = JSON.parse(bytes.toString("utf8"));
      if (report?.extractionDiagnostics?.actualPdfSha256 !== state.documentSha256 ||
          report?.rightsPreflight?.status !== "APPROVED" ||
          report?.decisionAudit?.catalogMutationAllowed !== false) {
        throw new Error("EVIDENCE_PIPELINE_OUTPUT_INTEGRITY_FAILED");
      }
      const completed = await ledger.completeAttempt(state.jobId, attempt, {
        reportPath: state.outputPath, reportSha256: sha(bytes),
      });
      return { executed: true, status: completed.status, jobId: state.jobId, attempt, reportPath: state.outputPath };
    } catch (error) {
      const failureCode = classifyFailure(error);
      const retryDecision = planEvidenceRetry({
        jobId: state.jobId,
        attemptCount: attempt,
        maxAttempts: state.maxAttempts,
        failureCode,
        failedChecks: ["parol6PipelineExecution"],
        now: now(),
      });
      const failed = await ledger.failAttempt(state.jobId, attempt, { failureCode, retryDecision });
      return {
        executed: true, status: failed.status, jobId: state.jobId, attempt,
        failureCode, retryDecision: retryDecision.decision,
      };
    }
  }

  async function runUntilIdle({ maxExecutions = 20, waitForRetries = true } = {}) {
    if (!Number.isSafeInteger(maxExecutions) || maxExecutions < 1 || maxExecutions > 100) {
      throw new TypeError("INVALID_EVIDENCE_QUEUE_DRAIN_LIMIT");
    }
    const results = [];
    while (results.length < maxExecutions) {
      const result = await runNext();
      if (result.executed) { results.push(result); continue; }
      if (!waitForRetries) break;
      const scheduled = (await ledger.listJobs())
        .filter((job) => job.status === "retry_scheduled" && Number.isSafeInteger(job.nextAttemptAt))
        .map((job) => job.nextAttemptAt);
      if (!scheduled.length) break;
      await sleep(Math.max(0, Math.min(...scheduled) - now()));
    }
    return { results, executions: results.length, idle: results.length < maxExecutions };
  }

  return { runNext, recover, runUntilIdle };
}

export async function runEvidenceQueue({ ledgerRoot, now = () => Date.now() } = {}) {
  const ledger = await new EvidenceJobLedger({ rootDir: ledgerRoot, now }).initialize();
  const queue = createEvidenceJobQueue({ ledger, now });
  const recovered = await queue.recover();
  const result = await queue.runNext();
  return { recovered, result, audit: await ledger.verifyAuditChain() };
}
