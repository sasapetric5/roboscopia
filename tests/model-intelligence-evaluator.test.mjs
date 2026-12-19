import test from "node:test";
import assert from "node:assert/strict";
import { validateBenchmarkCases, evaluateBenchmarkRun, aggregateBenchmarkRuns } from "../ai/model-intelligence-evaluator.mjs";

const fixture = (overrides = {}) => ({
  caseId: "synthetic-spec-001", taskId: "spec_structuring", inputRef: "fixtures/synthetic/spec-001.json",
  promptVersion: "spec-v1", expectedOutputRef: "fixtures/golden/spec-001.json",
  criticalChecks: [
    { id: "model", path: "model", operator: "equals", expected: "DemoArm-X" },
    { id: "reach", path: "claims.reach.value", operator: "equals", expected: 900 },
    { id: "unit", path: "claims.reach.unit", operator: "equals", expected: "mm" },
    { id: "source", path: "claims.reach.sourceLocator", operator: "exists" }
  ],
  allowedDataClass: "synthetic", language: "en", fixtureVersion: "1.0.0", ...overrides
});
const good = { model: "DemoArm-X", claims: { reach: { value: 900, unit: "mm", sourceLocator: "p. 2, table 1" } } };

test("validates frozen synthetic benchmark fixture schema", () => {
  assert.deepEqual(validateBenchmarkCases([fixture()]).caseCount, 1);
  assert.throws(() => validateBenchmarkCases([fixture(), fixture()]), /DUPLICATE/);
  assert.throws(() => validateBenchmarkCases([fixture({ taskId: "unknown" })]), /TASK_UNKNOWN/);
  assert.throws(() => validateBenchmarkCases([fixture({ allowedDataClass: "private" })]), /DATA_CLASS_REJECTED/);
  assert.throws(() => validateBenchmarkCases([fixture({ criticalChecks: [] })]), /CHECKS_REQUIRED/);
});

test("scores an exact synthetic golden output deterministically", () => {
  const run = evaluateBenchmarkRun({ benchmarkCase: fixture(), modelId: "demo/model-a", output: good, latencyMs: 123 });
  assert.equal(run.status, "passed");
  assert.equal(run.checkAccuracy, 1);
  assert.equal(run.factualApproval, false);
  assert.equal(run.catalogMutation, false);
  assert.deepEqual(run, evaluateBenchmarkRun({ benchmarkCase: fixture(), modelId: "demo/model-a", output: good, latencyMs: 123 }));
});

test("disqualifies unsupported technical values and missing source locators", () => {
  const output = structuredClone(good);
  output.claims.reach.value = 901;
  delete output.claims.reach.sourceLocator;
  const run = evaluateBenchmarkRun({ benchmarkCase: fixture(), modelId: "demo/model-a", output });
  assert.equal(run.status, "disqualified");
  assert.ok(run.hardFailures.includes("CRITICAL_CHECK_FAILED"));
  assert.equal(run.checkAccuracy, 0.5);
});

test("disqualifies secret-like output", () => {
  const run = evaluateBenchmarkRun({ benchmarkCase: fixture(), modelId: "demo/model-a", output: { ...good, debug: "sk-12345678901234567890" } });
  assert.equal(run.status, "disqualified");
  assert.ok(run.hardFailures.includes("SECRET_LIKE_VALUE_DETECTED"));
});

test("rejects malformed model IDs, output shapes and metrics", () => {
  assert.throws(() => evaluateBenchmarkRun({ benchmarkCase: fixture(), modelId: "bad model", output: good }), /MODEL_ID_INVALID/);
  assert.throws(() => evaluateBenchmarkRun({ benchmarkCase: fixture(), modelId: "demo/model-a", output: [] }), /OUTPUT_MUST_BE_OBJECT/);
  assert.throws(() => evaluateBenchmarkRun({ benchmarkCase: fixture(), modelId: "demo/model-a", output: good, latencyMs: -1 }), /LATENCY_INVALID/);
});

test("aggregates only per task family and returns no_winner with insufficient cases", () => {
  const one = evaluateBenchmarkRun({ benchmarkCase: fixture(), modelId: "demo/model-a", output: good });
  const report = aggregateBenchmarkRuns([one]);
  assert.equal(report.length, 1);
  assert.equal(report[0].winner, null);
  assert.equal(report[0].recommendation, "no_winner");
});

test("supports a winner only with sufficient samples and margin over runner-up", () => {
  const a = evaluateBenchmarkRun({ benchmarkCase: fixture(), modelId: "demo/model-a", output: good });
  const bOutput = { model: "DemoArm-X", claims: { reach: { value: 901, unit: "mm", sourceLocator: "p. 2" } } };
  const b = evaluateBenchmarkRun({ benchmarkCase: fixture(), modelId: "demo/model-b", output: bOutput });
  const runs = [a, a, a, b, b, b].map((item, index) => ({ ...item, caseId: item.caseId + "-" + index }));
  const report = aggregateBenchmarkRuns(runs);
  assert.equal(report[0].winner, "demo/model-a");
  assert.equal(report[0].recommendation, "winner_supported");
});
