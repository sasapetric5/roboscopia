import test from "node:test";
import assert from "node:assert/strict";
import { validateBenchmarkCases } from "../ai/model-intelligence-evaluator.mjs";
import { MODEL_INTELLIGENCE_FIXTURES, DEFERRED_TASK_FAMILIES } from "../ai/model-intelligence-fixtures.mjs";

test("synthetic corpus covers six executable task families with independent cases", () => {
  const result = validateBenchmarkCases(MODEL_INTELLIGENCE_FIXTURES);
  assert.equal(result.caseCount, 18);
  assert.deepEqual(result.taskFamilies, [
    "code_review", "conflict_detection", "pdf_locator_extraction",
    "source_research", "spec_structuring", "sr_en_technical"
  ]);
  assert.equal(new Set(MODEL_INTELLIGENCE_FIXTURES.map(item => item.caseId)).size, 18);
  assert.ok(MODEL_INTELLIGENCE_FIXTURES.every(item => item.allowedDataClass === "synthetic"));
});

test("visual interpretation remains explicitly deferred", () => {
  assert.equal(
    DEFERRED_TASK_FAMILIES.visual_interpretation,
    "disabled_pending_approved_vision_adapter_and_data_terms"
  );
  assert.ok(!MODEL_INTELLIGENCE_FIXTURES.some(item => item.taskId === "visual_interpretation"));
});
