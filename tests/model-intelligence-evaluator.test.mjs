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

test("returns no_winner when equally qualified models tie on independent fixtures", () => {
  const runs = [];
  for (const [index, reach] of [900, 910, 920].entries()) {
    const item = fixture({ caseId: `synthetic-spec-${index + 1}`, inputRef: `fixtures/synthetic/spec-${index + 1}.json`, expectedOutputRef: `fixtures/golden/spec-${index + 1}.json`, criticalChecks: [
      { id: "model", path: "model", operator: "equals", expected: "DemoArm-X" },
      { id: "reach", path: "claims.reach.value", operator: "equals", expected: reach },
      { id: "unit", path: "claims.reach.unit", operator: "equals", expected: "mm" },
      { id: "source", path: "claims.reach.sourceLocator", operator: "exists" }
    ] });
    const outputA = { model: "DemoArm-X", claims: { reach: { value: reach, unit: "mm", sourceLocator: `p. ${index + 2}` } } };
    const outputB = { model: "DemoArm-X", claims: { reach: { value: reach, unit: "mm", sourceLocator: `p. ${index + 2}` } } };
    runs.push(evaluateBenchmarkRun({ benchmarkCase: item, modelId: "demo/model-a", output: outputA }));
    runs.push(evaluateBenchmarkRun({ benchmarkCase: item, modelId: "demo/model-b", output: outputB }));
  }
  const report = aggregateBenchmarkRuns(runs);
  assert.equal(report[0].winner, null);
  assert.equal(report[0].recommendation, "no_winner");
});

test("rejects duplicate case/model runs instead of inflating sample counts", () => {
  const run = evaluateBenchmarkRun({ benchmarkCase: fixture(), modelId: "demo/model-a", output: good });
  assert.throws(() => aggregateBenchmarkRuns([run, run]), /DUPLICATE_CASE_MODEL/);
});

test("does not select a winner when the runner-up has no eligible samples", () => {
  const aRuns = [1, 2, 3].map(index => evaluateBenchmarkRun({ benchmarkCase: fixture({ caseId: `good-${index}` }), modelId: "demo/model-a", output: good }));
  const bad = evaluateBenchmarkRun({ benchmarkCase: fixture({ caseId: "bad-runner-up" }), modelId: "demo/model-b", output: {} });
  const report = aggregateBenchmarkRuns([...aRuns, bad]);
  assert.equal(report[0].winner, null);
  assert.equal(report[0].recommendation, "no_winner");
});


test("does not claim a winner when only one model was evaluated", () => {
  const runs = [1, 2, 3].map(index => evaluateBenchmarkRun({ benchmarkCase: fixture({ caseId: `single-${index}` }), modelId: "demo/model-a", output: good }));
  const report = aggregateBenchmarkRuns(runs);
  assert.equal(report[0].winner, null);
  assert.equal(report[0].recommendation, "no_winner");
});


test("scores non-critical quality only after every critical gate passes", () => {
  const item = fixture({ qualityChecks: [
    { id: "concise", path: "quality.concise", operator: "equals", expected: true, weight: 1 },
    { id: "complete", path: "quality.complete", operator: "equals", expected: true, weight: 3 }
  ] });
  const output = { ...good, quality: { concise: true, complete: false } };
  const run = evaluateBenchmarkRun({ benchmarkCase: item, modelId: "demo/model-a", output });
  assert.equal(run.status, "passed");
  assert.equal(run.qualityScore, 0.25);
  const unsafe = evaluateBenchmarkRun({ benchmarkCase: item, modelId: "demo/model-a", output: { ...output, claims: { reach: { value: 901, unit: "mm", sourceLocator: "p. 2" } } } });
  assert.equal(unsafe.status, "disqualified");
  assert.equal(unsafe.qualityScore, null);
});

test("supports a quality-based winner only across independent eligible fixtures", () => {
  const runs = [];
  for (const [index, reach] of [900, 910, 920].entries()) {
    const item = fixture({ caseId: `quality-${index + 1}`,
      criticalChecks: [
        { id: "model", path: "model", operator: "equals", expected: "DemoArm-X" },
        { id: "reach", path: "claims.reach.value", operator: "equals", expected: reach },
        { id: "unit", path: "claims.reach.unit", operator: "equals", expected: "mm" },
        { id: "source", path: "claims.reach.sourceLocator", operator: "exists" }
      ],
      qualityChecks: [
        { id: "complete", path: "quality.complete", operator: "equals", expected: true, weight: 3 },
        { id: "clear", path: "quality.clear", operator: "equals", expected: true, weight: 1 }
      ] });
    const base = { ...good, claims: { reach: { value: reach, unit: "mm", sourceLocator: `p. ${index + 2}` } } };
    runs.push(evaluateBenchmarkRun({ benchmarkCase: item, modelId: "demo/model-a",
      output: { ...base, quality: { complete: true, clear: true } } }));
    runs.push(evaluateBenchmarkRun({ benchmarkCase: item, modelId: "demo/model-b",
      output: { ...base, quality: { complete: false, clear: true } } }));
  }
  const report = aggregateBenchmarkRuns(runs);
  assert.equal(report[0].winner, "demo/model-a");
  assert.equal(report[0].observedMargin, 0.75);
});

test("rejects invalid quality weights and never lets quality compensate for critical failure", () => {
  assert.throws(() => validateBenchmarkCases([fixture({ qualityChecks: [
    { id: "bad-weight", path: "quality.ok", operator: "exists", weight: 0 }
  ] })]), /QUALITY_WEIGHT_INVALID/);
});
