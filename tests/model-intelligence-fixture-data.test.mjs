import test from "node:test";
import assert from "node:assert/strict";
import { evaluateBenchmarkRun, validateBenchmarkCases } from "../ai/model-intelligence-evaluator.mjs";
import { MODEL_INTELLIGENCE_FIXTURES } from "../ai/model-intelligence-fixtures.mjs";
import { MODEL_INTELLIGENCE_CASE_DATA } from "../ai/model-intelligence-fixture-data.mjs";

test("every frozen benchmark reference resolves to a unique synthetic input and golden output", () => {
  assert.equal(Object.keys(MODEL_INTELLIGENCE_CASE_DATA).length, 18);
  assert.equal(validateBenchmarkCases(MODEL_INTELLIGENCE_FIXTURES).caseCount, 18);
  for (const fixture of MODEL_INTELLIGENCE_FIXTURES) {
    const data = MODEL_INTELLIGENCE_CASE_DATA[fixture.caseId];
    assert.ok(data, `missing fixture data: ${fixture.caseId}`);
    assert.equal(fixture.inputRef, `inline:synthetic-input:${fixture.caseId}`);
    assert.equal(fixture.expectedOutputRef, `inline:synthetic-golden:${fixture.caseId}`);
    assert.equal(data.input.taskId, fixture.taskId);
    assert.equal(data.input.language, fixture.language);
    assert.equal(data.expectedOutput.taskId, fixture.taskId);
    assert.match(data.expectedOutput.sourceLocator, /^synthetic:\/\/golden\//);
    assert.equal(data.expectedOutput.unsupportedClaims, 0);
    assert.equal(evaluateBenchmarkRun({
      benchmarkCase: fixture,
      modelId: "roboscopia/synthetic-golden",
      output: data.expectedOutput
    }).status, "passed");
  }
});

test("golden data is independent, immutable, and contains no real-world evidence claims", () => {
  const values = Object.values(MODEL_INTELLIGENCE_CASE_DATA);
  assert.equal(new Set(values.map(item => JSON.stringify(item.input))).size, 18);
  assert.equal(new Set(values.map(item => JSON.stringify(item.expectedOutput))).size, 18);
  assert.ok(values.every(item => Object.isFrozen(item) && Object.isFrozen(item.input) && Object.isFrozen(item.expectedOutput)));
  assert.ok(values.every(item => item.expectedOutput.sourceLocator.startsWith("synthetic://")));
});

test("wrong task-specific answer, number, unit, or conflict decision fails a critical gate", () => {
  for (const fixture of MODEL_INTELLIGENCE_FIXTURES) {
    const golden = MODEL_INTELLIGENCE_CASE_DATA[fixture.caseId].expectedOutput;
    const output = structuredClone(golden);
    output.result = { ...output.result, deliberatelyWrong: true };
    const evaluated = evaluateBenchmarkRun({
      benchmarkCase: fixture,
      modelId: "roboscopia/synthetic-negative-control",
      output
    });
    assert.equal(evaluated.status, "disqualified", fixture.caseId);
    assert.ok(evaluated.hardFailures.includes("CRITICAL_CHECK_FAILED"), fixture.caseId);
    assert.ok(evaluated.checks.some(check => check.id === "golden_result_exact_match" && !check.passed), fixture.caseId);
  }
});
