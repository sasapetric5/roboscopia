// Deterministic PAROL6 workflow runner inspired by DeepSeek Harness workflow/subagent patterns.
// Only trusted, dependency-injected handlers run. No eval, VM, shell, dynamic imports, or model-generated code.

export const PAROL6_STEPS = Object.freeze(["research", "extraction", "evidence", "rights", "review"]);
const STEP_SET = new Set(PAROL6_STEPS);
const STEP_TIMEOUT_MS = 30_000;
const MAX_SUMMARY = 500;
const MAX_EVIDENCE_REFS = 30;
const STATUSES = new Set(["passed", "needs_verification", "quarantine", "failed"]);

function validArtifactRef(artifact, jobId, step) {
  return artifact && typeof artifact === "object" && !Array.isArray(artifact) &&
    Object.keys(artifact).length === 4 &&
    Object.keys(artifact).every(key => ["key", "sha256", "contentType", "byteSize"].includes(key)) &&
    /^[a-f0-9]{64}$/.test(artifact.sha256 || "") &&
    artifact.key === "parol6/" + jobId + "/" + step + "/" + artifact.sha256 + ".json" &&
    artifact.contentType === "application/json" &&
    Number.isSafeInteger(artifact.byteSize) && artifact.byteSize >= 2 && artifact.byteSize <= 1_048_576;
}

function normalizeResult(value, jobId, step) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      !STATUSES.has(value.status) ||
      (value.summary !== undefined && (typeof value.summary !== "string" || value.summary.length > MAX_SUMMARY)) ||
      (value.evidenceRefs !== undefined && (!Array.isArray(value.evidenceRefs) || value.evidenceRefs.length > MAX_EVIDENCE_REFS ||
        value.evidenceRefs.some(ref => typeof ref !== "string" || ref.length > 200))) ||
      (value.artifactRef !== undefined && !validArtifactRef(value.artifactRef, jobId, step))) {
    throw new Error("INVALID_PAROL6_STEP_RESULT");
  }
  return {
    status: value.status,
    summary: value.summary || "",
    evidenceRefs: value.evidenceRefs || [],
    ...(value.artifactRef ? { artifactRef: value.artifactRef } : {}),
    ...(value.reasonCode && /^[A-Z0-9_]{2,80}$/.test(value.reasonCode) ? { reasonCode: value.reasonCode } : {}),
  };
}

async function withTimeout(promise, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("PAROL6_STEP_TIMEOUT")), ms); }),
    ]);
  } finally { clearTimeout(timer); }
}

export function createParol6WorkflowRunner({ handlers, registry, now = () => Date.now(), timeoutMs = STEP_TIMEOUT_MS } = {}) {
  if (!handlers || typeof handlers !== "object" || !registry ||
      typeof registry.transition !== "function" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new TypeError("PAROL6_WORKFLOW_DEPENDENCIES_REQUIRED");
  }
  for (const step of PAROL6_STEPS) {
    if (typeof handlers[step] !== "function") throw new TypeError("PAROL6_HANDLER_REQUIRED:" + step);
  }

  return async function run({ jobId, sourceId, signal } = {}) {
    if (typeof jobId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(jobId) ||
        typeof sourceId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(sourceId)) {
      return { ok: false, code: "INVALID_PAROL6_WORKFLOW_INPUT" };
    }
    const started = await registry.transition({ jobId, status: "running", now: now(), currentStep: "research" });
    if (!started.ok) return started;

    const results = [];
    for (const step of PAROL6_STEPS) {
      if (signal?.aborted) {
        const stopped = await registry.transition({ jobId, status: "cancelled", now: now(), outcome: { code: "CANCELLED" } });
        return { ok: false, code: "CANCELLED", results, registry: stopped };
      }
      const mark = await registry.transition({ jobId, status: "running", now: now(), currentStep: step });
      if (!mark.ok) return { ok: false, code: mark.code, results };
      let result;
      try {
        result = normalizeResult(await withTimeout(
          Promise.resolve().then(() => handlers[step]({ jobId, sourceId, priorResults: results, signal })),
          timeoutMs,
        ), jobId, step);
      } catch (error) {
        const code = error?.message === "PAROL6_STEP_TIMEOUT" ? "STEP_TIMEOUT" : "STEP_EXECUTION_FAILED";
        await registry.transition({ jobId, status: "failed", now: now(), outcome: { code, summary: step } });
        return { ok: false, code, failedStep: step, results };
      }
      results.push({ step, ...result });
      if (result.status === "failed") {
        await registry.transition({ jobId, status: "failed", now: now(), outcome: { code: result.reasonCode || "STEP_FAILED", summary: step }, completedStep: step });
        return { ok: false, code: "STEP_FAILED", failedStep: step, results };
      }
      if (result.status !== "passed") {
        // Every stage is fail-closed. Unresolved research, extraction, evidence,
        // rights, or review must never be treated as success or advance the workflow.
        const code = result.reasonCode || (result.status === "quarantine" ? "QUARANTINED" : "VERIFICATION_REQUIRED");
        await registry.transition({
          jobId, status: "needs_review", now: now(),
          outcome: { code, summary: step }, completedStep: step,
        });
        return { ok: true, status: "needs_review", results };
      }
      const progress = await registry.transition({
        jobId, status: "running", now: now(), currentStep: PAROL6_STEPS[PAROL6_STEPS.indexOf(step) + 1] || "review",
        completedStep: step,
      });
      if (!progress.ok) return { ok: false, code: progress.code, results };
    }
    const done = await registry.transition({
      jobId, status: "completed", now: now(),
      outcome: { code: "WORKFLOW_COMPLETED", summary: "All five workflow stages completed; publication is not performed by this runner." },
    });
    return done.ok ? { ok: true, status: "completed", publicationPerformed: false, results } : done;
  };
}
