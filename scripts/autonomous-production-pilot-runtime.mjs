import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { createPublicationAuditStore, verifyPublicationAuditLog } from "./publication-audit-store.mjs";
import { evaluateAutonomousProductionPilot } from "./autonomous-production-pilot.mjs";

const safeAuditId = value => /^[a-z0-9][a-z0-9._-]{0,119}$/i.test(value);
const canonical = value => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value) ?? "null";
};
const isWithin = (root, target) => {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith(".." + path.sep) &&
    relative !== ".." && !path.isAbsolute(relative));
};
async function assertPrivateAuditPath(auditPath, publicRoot) {
  if (typeof publicRoot !== "string" || !publicRoot.trim()) {
    throw new TypeError("PILOT_PUBLIC_ROOT_REQUIRED");
  }
  const root = path.resolve(publicRoot);
  const audit = path.resolve(auditPath);
  if (isWithin(root, audit)) throw new Error("PILOT_AUDIT_MUST_BE_OUTSIDE_PUBLIC_ROOT");
  await mkdir(root, { recursive: true });
  await mkdir(path.dirname(audit), { recursive: true });
  const [realRoot, realAuditDir] = await Promise.all([
    realpath(root), realpath(path.dirname(audit))
  ]);
  if (isWithin(realRoot, realAuditDir)) {
    throw new Error("PILOT_AUDIT_PRIVATE_PATH_VIOLATION");
  }
  try {
    await lstat(audit);
    const realAuditFile = await realpath(audit);
    if (isWithin(realRoot, realAuditFile)) {
      throw new Error("PILOT_AUDIT_FILE_SYMLINK_VIOLATION");
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
const stableDecisionId = (runId, candidateId) =>
  "pilot-" + createHash("sha256").update(runId + ":" + candidateId).digest("hex").slice(0, 48);

async function readVerifiedEntries(filePath) {
  const integrity = await verifyPublicationAuditLog(filePath);
  if (!integrity.valid) throw new Error("PILOT_AUDIT_INTEGRITY_FAILURE:" + integrity.reason);
  const content = await readFile(filePath, "utf8").catch(error =>
    error.code === "ENOENT" ? "" : Promise.reject(error));
  return content.split("\n").filter(Boolean).map(line => JSON.parse(line));
}

/**
 * Execute the existing Pilot 100 evaluator and persist its lifecycle in the
 * existing single-writer, hash-chained publication audit store.
 *
 * Re-running the same immutable manifest resumes missing audit writes. It
 * reuses the original run timestamp and deterministic event IDs, so already
 * persisted events are idempotent. This runner remains dry-run only.
 */
export async function runAutonomousProductionPilotWithAudit({
  candidates,
  expectedCount = 100,
  generatedAt = "1970-01-01T00:00:00.000Z",
  policyVersion = "1.0.0",
  auditPath,
  publicRoot
} = {}) {
  if (typeof auditPath !== "string" || !auditPath.trim()) {
    throw new TypeError("PILOT_AUDIT_PATH_REQUIRED");
  }

  await assertPrivateAuditPath(auditPath, publicRoot);
  const initialReport = evaluateAutonomousProductionPilot({
    candidates, expectedCount, generatedAt, policyVersion
  });
  const runId = initialReport.runId;
  const inputSha256 = createHash("sha256").update(canonical(candidates)).digest("hex");
  if (!safeAuditId(runId)) throw new Error("PILOT_RUN_ID_UNSAFE_FOR_AUDIT");

  await assertPrivateAuditPath(auditPath, publicRoot);
  const entries = await readVerifiedEntries(auditPath);
  const priorStart = entries.find(item => item.event === "pilot_run_started" && item.runId === runId);
  if (priorStart && priorStart.manifestSha256 !== initialReport.manifest.sha256) {
    throw new Error("PILOT_RUN_MANIFEST_CONFLICT");
  }
  if (priorStart && priorStart.inputSha256 !== inputSha256) {
    throw new Error("PILOT_RUN_INPUT_CONFLICT");
  }
  if (priorStart && priorStart.policyVersion !== policyVersion) {
    throw new Error("PILOT_RUN_POLICY_CONFLICT");
  }

  const runTimestamp = priorStart?.generatedAt ?? generatedAt;
  const report = runTimestamp === generatedAt ? initialReport : evaluateAutonomousProductionPilot({
    candidates, expectedCount, generatedAt: runTimestamp, policyVersion
  });
  if (report.manifest.sha256 !== initialReport.manifest.sha256 || report.runId !== runId) {
    throw new Error("PILOT_RUN_IDENTITY_CHANGED");
  }

  const completed = entries.some(item =>
    item.event === "pilot_run_completed" && item.runId === runId);
  if (completed) {
    return {
      status: "already_completed",
      runId,
      report,
      audit: { appended: 0, idempotent: 0, completedPreviously: true }
    };
  }

  const record = createPublicationAuditStore({ filePath: auditPath });
  let appended = 0;
  let idempotent = 0;
  const save = async event => {
    const result = await record(event);
    if (result.appended) appended++;
    if (result.idempotent) idempotent++;
    return result;
  };

  try {
    await save({
      schemaVersion: "1.0.0",
      candidateId: runId,
      decisionId: runId + "-started",
      runId,
      manifestSha256: report.manifest.sha256,
      inputSha256,
      candidateCount: report.summary.received,
      policyVersion,
      decision: "DRY_RUN_STARTED",
      event: "pilot_run_started",
      generatedAt: runTimestamp
    });

    for (const result of report.candidates) {
      const auditCandidateId = safeAuditId(result.candidateId)
        ? result.candidateId
        : "candidate-" + createHash("sha256").update(result.candidateId).digest("hex").slice(0, 32);
      await save({
        schemaVersion: "1.0.0",
        candidateId: auditCandidateId,
        decisionId: stableDecisionId(runId, result.candidateId),
        runId,
        originalCandidateId: result.candidateId,
        manifestSha256: report.manifest.sha256,
        candidateStatus: result.status,
        reasonCodes: result.reasonCodes ?? [],
        readinessDecision: result.readiness?.decision ?? null,
        readinessReasonCodes: result.readiness?.reasonCodes ?? [],
        publicationActionPerformed: false,
        decision: "DRY_RUN_EVALUATED",
        event: "pilot_candidate_evaluated",
        generatedAt: runTimestamp
      });
    }

    await save({
      schemaVersion: "1.0.0",
      candidateId: runId,
      decisionId: runId + "-completed",
      runId,
      manifestSha256: report.manifest.sha256,
      summary: report.summary,
      decision: "DRY_RUN_COMPLETED",
      event: "pilot_run_completed",
      generatedAt: runTimestamp
    });
    return {
      status: "completed",
      runId,
      report,
      audit: { appended, idempotent, completedPreviously: false }
    };
  } catch (error) {
    try {
      await save({
        schemaVersion: "1.0.0",
        candidateId: runId,
        decisionId: runId + "-interrupted",
        runId,
        manifestSha256: report.manifest.sha256,
        decision: "DRY_RUN_INTERRUPTED",
        reasonCode: "RUN_RESUMABLE_AFTER_INTERRUPTION",
        event: "pilot_run_interrupted",
        generatedAt: runTimestamp
      });
    } catch {
      // Preserve the original failure; a broken audit sink must never be masked.
    }
    return {
      status: "interrupted",
      runId,
      report,
      audit: { appended, idempotent, completedPreviously: false },
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

/** Return a verified recovery snapshot without changing the audit log. */
export async function inspectAutonomousProductionPilotRun({ auditPath, publicRoot, runId } = {}) {
  if (typeof auditPath !== "string" || !auditPath.trim() || !safeAuditId(runId ?? "")) {
    throw new TypeError("PILOT_AUDIT_PATH_AND_RUN_ID_REQUIRED");
  }
  await assertPrivateAuditPath(auditPath, publicRoot);
  const entries = await readVerifiedEntries(auditPath);
  const events = entries.filter(item => item.runId === runId);
  const started = events.find(item => item.event === "pilot_run_started");
  if (!started) return { found: false, runId, evaluatedCandidates: [], completed: false, resumable: false };
  const evaluatedCandidates = [...new Set(events
    .filter(item => item.event === "pilot_candidate_evaluated")
    .map(item => item.originalCandidateId))];
  const completed = events.some(item => item.event === "pilot_run_completed");
  return {
    found: true,
    runId,
    manifestSha256: started.manifestSha256,
    expectedCandidates: started.candidateCount,
    evaluatedCandidates,
    evaluatedCount: evaluatedCandidates.length,
    completed,
    resumable: !completed,
    interrupted: events.some(item => item.event === "pilot_run_interrupted")
  };
}
