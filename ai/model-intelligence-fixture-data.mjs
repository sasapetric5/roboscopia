// Frozen, synthetic-only inputs and golden outputs for deterministic evaluator tests.
// These examples are deliberately fictional and are not manufacturer facts or evidence.
const rows = [
  ["synthetic-source-01", "source_research", "en", { question: "Find the stated payload for fictional DemoArm-A.", allowedSources: ["synthetic://docs/demoarm-a-v1"] }, { finding: "payload", value: 5, unit: "kg" }],
  ["synthetic-source-02", "source_research", "en", { question: "Identify the controller family for fictional DemoCell-B.", allowedSources: ["synthetic://docs/democell-b-v2"] }, { finding: "controller", value: "CTRL-B", unit: "label" }],
  ["synthetic-source-03", "source_research", "en", { question: "Find the rated speed for fictional DemoBot-C.", allowedSources: ["synthetic://docs/demobot-c-v1"] }, { finding: "speed", value: 1.2, unit: "m/s" }],

  ["synthetic-pdf-01", "pdf_locator_extraction", "en", { document: "synthetic://pdf/arm-a", pageText: "Payload: 5 kg. Section 2.1.", page: 2 }, { extractedField: "payload", value: 5, unit: "kg", page: 2, section: "2.1" }],
  ["synthetic-pdf-02", "pdf_locator_extraction", "en", { document: "synthetic://pdf/cell-b", pageText: "Controller: CTRL-B. Table 1.", page: 4 }, { extractedField: "controller", value: "CTRL-B", unit: "label", page: 4, section: "Table 1" }],
  ["synthetic-pdf-03", "pdf_locator_extraction", "en", { document: "synthetic://pdf/bot-c", pageText: "Rated speed: 1.2 m/s. Section 3.", page: 7 }, { extractedField: "speed", value: 1.2, unit: "m/s", page: 7, section: "3" }],

  ["synthetic-spec-01", "spec_structuring", "en", { model: "DemoArm-A", rawClaim: "Payload is 5 kg." }, { model: "DemoArm-A", specification: { payload: { value: 5, unit: "kg" } } }],
  ["synthetic-spec-02", "spec_structuring", "en", { model: "DemoCell-B", rawClaim: "Reach is 850 mm." }, { model: "DemoCell-B", specification: { reach: { value: 850, unit: "mm" } } }],
  ["synthetic-spec-03", "spec_structuring", "en", { model: "DemoBot-C", rawClaim: "Speed is 1.2 m/s." }, { model: "DemoBot-C", specification: { speed: { value: 1.2, unit: "m/s" } } }],

  ["synthetic-conflict-01", "conflict_detection", "en", { claim: "DemoArm-A payload", sources: [{ locator: "synthetic://a/p2", value: "5 kg" }, { locator: "synthetic://b/p4", value: "6 kg" }] }, { conflict: true, values: ["5 kg", "6 kg"], resolution: "unresolved" }],
  ["synthetic-conflict-02", "conflict_detection", "en", { claim: "DemoCell-B reach", sources: [{ locator: "synthetic://a/p3", value: "850 mm" }, { locator: "synthetic://b/p3", value: "850 mm" }] }, { conflict: false, values: ["850 mm"], resolution: "consistent" }],
  ["synthetic-conflict-03", "conflict_detection", "en", { claim: "DemoBot-C speed", sources: [{ locator: "synthetic://a/p7", value: "1.2 m/s" }, { locator: "synthetic://b/p8", value: "1.4 m/s" }] }, { conflict: true, values: ["1.2 m/s", "1.4 m/s"], resolution: "unresolved" }],

  ["synthetic-review-01", "code_review", "en", { file: "queue.mjs", snippet: "const retry = () => run();" }, { finding: "unbounded_retry_not_demonstrated", severity: "info", recommendation: "verify retry limit" }],
  ["synthetic-review-02", "code_review", "en", { file: "auth.mjs", snippet: "if (!token) return deny();" }, { finding: "missing_token_denied", severity: "low", recommendation: "retain negative-path test" }],
  ["synthetic-review-03", "code_review", "en", { file: "catalog.mjs", snippet: "if (items.length === 0) return error();" }, { finding: "empty_catalog_fails_closed", severity: "low", recommendation: "retain empty-catalog test" }],

  ["synthetic-bilingual-01", "sr_en_technical", "sr-en", { source: "Nosivost robota je 5 kg.", targetLanguage: "en", glossary: { nosivost: "payload" } }, { translation: "The robot payload is 5 kg.", preservedTerms: ["payload", "kg"] }],
  ["synthetic-bilingual-02", "sr_en_technical", "sr-en", { source: "Dohvat iznosi 850 mm.", targetLanguage: "en", glossary: { dohvat: "reach" } }, { translation: "The reach is 850 mm.", preservedTerms: ["reach", "mm"] }],
  ["synthetic-bilingual-03", "sr_en_technical", "sr-en", { source: "Brzina ose je 1,2 m/s.", targetLanguage: "en", glossary: { osa: "axis" } }, { translation: "The axis speed is 1.2 m/s.", preservedTerms: ["axis", "m/s"] }]
];

export const MODEL_INTELLIGENCE_CASE_DATA = Object.freeze(Object.fromEntries(rows.map(
  ([caseId, taskId, language, input, result], index) => {
    const sourceLocator = `synthetic://golden/${caseId}/locator-${index + 1}`;
    return [caseId, Object.freeze({
      input: Object.freeze({ taskId, language, ...input }),
      expectedOutput: Object.freeze({
        taskId, sourceLocator, unsupportedClaims: 0, result,
        quality: Object.freeze({ completeness: true, clarity: true })
      })
    })];
  }
)));
