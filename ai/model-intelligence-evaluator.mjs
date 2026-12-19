// Offline, deterministic evaluator for frozen synthetic model-intelligence fixtures.
// This module never calls providers, reads credentials, mutates catalogs, or approves evidence.
const TASKS = new Set([
  "source_research", "pdf_locator_extraction", "spec_structuring",
  "conflict_detection", "code_review", "sr_en_technical", "visual_interpretation"
]);
const DATA_CLASSES = new Set(["synthetic", "cleared_public"]);
const LANGUAGES = new Set(["sr", "en", "sr-en"]);
const OPERATORS = new Set(["equals", "includes", "exists", "not_equals"]);

function plain(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function atPath(value, path) {
  return path.split(".").reduce((current, key) =>
    current !== null && typeof current === "object" ? current[key] : undefined, value);
}
function checkValue(actual, check) {
  switch (check.operator) {
    case "exists": return actual !== undefined && actual !== null;
    case "equals": return JSON.stringify(actual) === JSON.stringify(check.expected);
    case "not_equals": return JSON.stringify(actual) !== JSON.stringify(check.expected);
    case "includes":
      return typeof actual === "string" ? actual.includes(String(check.expected))
        : Array.isArray(actual) ? actual.some(item => JSON.stringify(item) === JSON.stringify(check.expected))
        : false;
    default: return false;
  }
}
function containsCredentialLikeValue(value) {
  const serialized = JSON.stringify(value);
  return /(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|nvapi-[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._~-]{16,})/.test(serialized);
}

export function validateBenchmarkCases(cases) {
  if (!Array.isArray(cases)) throw new TypeError("BENCHMARK_CASES_MUST_BE_ARRAY");
  const ids = new Set();
  for (const item of cases) {
    if (!plain(item)) throw new TypeError("BENCHMARK_CASE_MUST_BE_OBJECT");
    const required = ["caseId", "taskId", "inputRef", "promptVersion", "expectedOutputRef", "criticalChecks", "allowedDataClass", "language", "fixtureVersion"];
    for (const key of required) {
      if (key === "criticalChecks") {
        if (!Array.isArray(item[key]) || item[key].length === 0) throw new Error("BENCHMARK_CRITICAL_CHECKS_REQUIRED");
      } else if (typeof item[key] !== "string" || !item[key].trim()) {
        throw new Error("BENCHMARK_CASE_FIELD_INVALID:" + key);
      }
    }
    if (ids.has(item.caseId)) throw new Error("BENCHMARK_CASE_ID_DUPLICATE:" + item.caseId);
    ids.add(item.caseId);
    if (!TASKS.has(item.taskId)) throw new Error("BENCHMARK_TASK_UNKNOWN:" + item.taskId);
    if (!DATA_CLASSES.has(item.allowedDataClass)) throw new Error("BENCHMARK_DATA_CLASS_REJECTED");
    if (!LANGUAGES.has(item.language)) throw new Error("BENCHMARK_LANGUAGE_INVALID");
    if (!Array.isArray(item.criticalChecks) || item.criticalChecks.length === 0) throw new Error("BENCHMARK_CRITICAL_CHECKS_REQUIRED");
    if (item.qualityChecks !== undefined && !Array.isArray(item.qualityChecks)) throw new Error("BENCHMARK_QUALITY_CHECKS_INVALID");
    for (const check of [...item.criticalChecks, ...(item.qualityChecks ?? [])]) {
      if (!plain(check) || typeof check.id !== "string" || !check.id.trim() ||
          typeof check.path !== "string" || !check.path.trim() || !OPERATORS.has(check.operator)) {
        throw new Error("BENCHMARK_CRITICAL_CHECK_INVALID");
      }
      if (check.operator !== "exists" && !Object.hasOwn(check, "expected")) throw new Error("BENCHMARK_EXPECTED_VALUE_REQUIRED");
    }
    for (const check of item.qualityChecks ?? []) {
      if (!Number.isFinite(check.weight) || check.weight <= 0) throw new Error("BENCHMARK_QUALITY_WEIGHT_INVALID");
    }
  }
  return { valid: true, caseCount: cases.length, taskFamilies: [...new Set(cases.map(item => item.taskId))].sort() };
}

export function evaluateBenchmarkRun({ benchmarkCase, modelId, output, latencyMs = null, inputTokens = null, outputTokens = null }) {
  validateBenchmarkCases([benchmarkCase]);
  if (typeof modelId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(modelId)) throw new Error("BENCHMARK_MODEL_ID_INVALID");
  if (!plain(output)) throw new Error("BENCHMARK_OUTPUT_MUST_BE_OBJECT");
  if (latencyMs !== null && (!Number.isFinite(latencyMs) || latencyMs < 0)) throw new Error("BENCHMARK_LATENCY_INVALID");
  for (const count of [inputTokens, outputTokens]) if (count !== null && (!Number.isInteger(count) || count < 0)) throw new Error("BENCHMARK_TOKEN_COUNT_INVALID");

  const checks = benchmarkCase.criticalChecks.map(check => ({
    id: check.id, path: check.path, passed: checkValue(atPath(output, check.path), check)
  }));
  const qualityChecks = (benchmarkCase.qualityChecks ?? []).map(check => ({
    id: check.id, path: check.path, weight: check.weight,
    passed: checkValue(atPath(output, check.path), check)
  }));
  const qualityWeight = qualityChecks.reduce((sum, check) => sum + check.weight, 0);
  const qualityScore = qualityWeight > 0 && checks.every(check => check.passed)
    ? qualityChecks.reduce((sum, check) => sum + (check.passed ? check.weight : 0), 0) / qualityWeight
    : null;
  const secretLeak = containsCredentialLikeValue(output);
  const failedChecks = checks.filter(check => !check.passed).map(check => check.id);
  const hardFailures = [
    ...(failedChecks.length ? ["CRITICAL_CHECK_FAILED"] : []),
    ...(secretLeak ? ["SECRET_LIKE_VALUE_DETECTED"] : [])
  ];
  return Object.freeze({
    caseId: benchmarkCase.caseId, taskId: benchmarkCase.taskId, modelId,
    status: hardFailures.length ? "disqualified" : "passed",
    hardFailures, checks, passedChecks: checks.length - failedChecks.length,
    totalChecks: checks.length, checkAccuracy: checks.length ? (checks.length - failedChecks.length) / checks.length : null,
    qualityChecks, qualityScore,
    latencyMs, inputTokens, outputTokens,
    factualApproval: false, evidenceApproval: false, catalogMutation: false, publicationAuthorized: false
  });
}

export function aggregateBenchmarkRuns(runs, { minimumCases = 3, minimumMargin = 0.05 } = {}) {
  if (!Array.isArray(runs)) throw new TypeError("BENCHMARK_RUNS_MUST_BE_ARRAY");
  if (!Number.isInteger(minimumCases) || minimumCases < 1 || !Number.isFinite(minimumMargin) || minimumMargin < 0 || minimumMargin > 1) {
    throw new Error("BENCHMARK_AGGREGATION_OPTIONS_INVALID");
  }
  const groups = new Map();
  const seenRuns = new Set();
  for (const run of runs) {
    if (!plain(run) || typeof run.caseId !== "string" || !run.caseId.trim() ||
        typeof run.taskId !== "string" || typeof run.modelId !== "string" ||
        !["passed", "disqualified"].includes(run.status) || !Number.isFinite(run.checkAccuracy) ||
        run.checkAccuracy < 0 || run.checkAccuracy > 1 ||
        (run.qualityScore !== null && run.qualityScore !== undefined &&
          (!Number.isFinite(run.qualityScore) || run.qualityScore < 0 || run.qualityScore > 1))) {
      throw new Error("BENCHMARK_RUN_INVALID");
    }
    const uniqueKey = run.taskId + "\u0000" + run.modelId + "\u0000" + run.caseId;
    if (seenRuns.has(uniqueKey)) throw new Error("BENCHMARK_RUN_DUPLICATE_CASE_MODEL");
    seenRuns.add(uniqueKey);
    const key = run.taskId + "\u0000" + run.modelId;
    const list = groups.get(key) ?? [];
    list.push(run); groups.set(key, list);
  }
  const byTask = new Map();
  for (const [key, items] of groups) {
    const [taskId, modelId] = key.split("\u0000");
    const eligible = items.filter(item => item.status === "passed");
    const summary = { modelId, sampleCount: items.length, passedCount: eligible.length,
      disqualifiedCount: items.length - eligible.length,
      meanCheckAccuracy: eligible.length ? eligible.reduce((sum, item) => sum + item.checkAccuracy, 0) / eligible.length : null,
      qualitySampleCount: eligible.filter(item => Number.isFinite(item.qualityScore)).length,
      meanQualityScore: eligible.some(item => Number.isFinite(item.qualityScore))
        ? eligible.filter(item => Number.isFinite(item.qualityScore)).reduce((sum, item) => sum + item.qualityScore, 0) /
          eligible.filter(item => Number.isFinite(item.qualityScore)).length : null };
    const list = byTask.get(taskId) ?? []; list.push(summary); byTask.set(taskId, list);
  }
  return [...byTask.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([taskId, models]) => {
    models.sort((a, b) => (b.meanQualityScore ?? -1) - (a.meanQualityScore ?? -1) || a.modelId.localeCompare(b.modelId));
    const top = models[0], next = models[1];
    const enough = top && top.sampleCount >= minimumCases && top.passedCount >= minimumCases;
    const margin = next && top?.meanQualityScore !== null && top?.meanQualityScore !== undefined &&
      next.meanQualityScore !== null && next.meanQualityScore !== undefined &&
      top.qualitySampleCount >= minimumCases && next.qualitySampleCount >= minimumCases
      ? top.meanQualityScore - next.meanQualityScore : null;
    const winner = enough && next && next.sampleCount >= minimumCases && next.passedCount >= minimumCases &&
      margin !== null && margin > minimumMargin ? top.modelId : null;
    return { taskId, models, winner, recommendation: winner ? "winner_supported" : "no_winner",
      minimumCases, minimumMargin, observedMargin: margin };
  });
}
