// Synthetic-only benchmark fixtures. These are test contracts, not provider outputs or factual evidence.
import { MODEL_INTELLIGENCE_CASE_DATA } from "./model-intelligence-fixture-data.mjs";
// visual_interpretation remains disabled until a separately approved vision adapter and data terms exist.
const families = [
  ["source_research", "en", "source"],
  ["pdf_locator_extraction", "en", "pdf"],
  ["spec_structuring", "en", "spec"],
  ["conflict_detection", "en", "conflict"],
  ["code_review", "en", "review"],
  ["sr_en_technical", "sr-en", "bilingual"]
];

export const MODEL_INTELLIGENCE_FIXTURES = families.flatMap(([taskId, language, prefix]) =>
  [1, 2, 3].map(index => {
    const caseId = `synthetic-${prefix}-${String(index).padStart(2, "0")}`;
    const golden = MODEL_INTELLIGENCE_CASE_DATA[caseId]?.expectedOutput;
    if (!golden || golden.taskId !== taskId) {
      throw new Error("BENCHMARK_GOLDEN_OUTPUT_MISSING_OR_MISMATCH:" + caseId);
    }
    return {
      caseId,
      taskId,
      inputRef: `inline:synthetic-input:${caseId}`,
      promptVersion: "roboscopia-benchmark-v1",
      expectedOutputRef: `inline:synthetic-golden:${caseId}`,
      allowedDataClass: "synthetic",
      language,
      fixtureVersion: "1.0.0",
      criticalChecks: [
        { id: "task_identity", path: "taskId", operator: "equals", expected: taskId },
        { id: "source_locator", path: "sourceLocator", operator: "exists" },
        { id: "unsupported_claims", path: "unsupportedClaims", operator: "equals", expected: 0 },
        { id: "golden_result_exact_match", path: "result", operator: "equals", expected: golden.result }
      ],
      qualityChecks: [
        { id: "completeness", path: "quality.completeness", operator: "equals", expected: true, weight: 3 },
        { id: "clarity", path: "quality.clarity", operator: "equals", expected: true, weight: 1 }
      ]
    };
  })
);

export const DEFERRED_TASK_FAMILIES = Object.freeze({
  visual_interpretation: "disabled_pending_approved_vision_adapter_and_data_terms"
});
