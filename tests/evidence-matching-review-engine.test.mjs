import test from "node:test";
import assert from "node:assert/strict";
import { buildEvidenceMatchingReport } from "../scripts/evidence-matching-review-engine.mjs";

const db = { schemaVersion: "2.1.0" };
const claim = { claimId: "claim-1", modelId: "spot", model: "Spot", specification: "Maximum speed", value: 1.6, unit: "m/s", configurationId: null, sourceId: "src-1", sourceUrl: "https://manufacturer.example/spec" };
const sourceReport = { claims: [claim] };
const candidate = (overrides = {}) => ({
  candidateId: "candidate-1", field: "speed", extractedValue: 1.6, unit: "m/s", modelId: "spot",
  configurationId: null, sourceUrl: "https://manufacturer.example/manual.pdf", sourceId: "src-1", documentSha256: "abc",
  exactMatch: "Maximum speed 1.6 m/s", evidenceQuote: "Maximum speed 1.6 m/s",
  evidenceLocator: { page: 4, line: 12, section: "Performance" }, reviewStatus: "extracted_unverified", ...overrides,
});

test("matches exact model, field, value and unit but never approves", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate()] }], [], Date.parse("2026-11-20"));
  assert.equal(report.matches[0].status, "value_match_unverified");
  assert.equal(report.matches[0].catalogMutationAllowed, false);
  assert.equal(report.policy.automaticApproval, false);
});
test("compares compatible units without changing source values", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate({ extractedValue: 5.76, unit: "km/h" })] }]);
  assert.equal(report.matches[0].status, "value_match_unverified");
  assert.equal(report.matches[0].valueComparison, "equal_converted");
  assert.equal(report.matches[0].catalog.value, 1.6);
  assert.equal(report.matches[0].evidence.extractedValue, 5.76);
});
test("flags value mismatch", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate({ extractedValue: 2.1 })] }]);
  assert.equal(report.matches[0].status, "value_mismatch");
});
test("flags incompatible units", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate({ unit: "mph" })] }]);
  assert.equal(report.matches[0].status, "value_mismatch");
});
test("flags model and configuration mismatch", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate({ modelId: "go2" })] }]);
  assert.equal(report.matches[0].status, "model_mismatch");
  const configured = buildEvidenceMatchingReport(db, { claims: [{ ...claim, configurationId: "edu" }] }, [{ candidates: [candidate()] }]);
  assert.equal(configured.matches[0].status, "configuration_mismatch");
});
test("requires exact document ID, revision and SHA-256 when catalog claim declares them", () => {
  const expected = {
    ...claim,
    documentId: "doc-spot-rev-b",
    documentRevision: "Rev B",
    documentSha256: "a".repeat(64),
  };
  const exact = candidate({
    documentId: "doc-spot-rev-b",
    documentRevision: "Rev B",
    documentSha256: "a".repeat(64),
  });
  const matched = buildEvidenceMatchingReport(db, { claims: [expected] }, [{ candidates: [exact] }]);
  assert.equal(matched.matches[0].status, "value_match_unverified");
  const wrongRevision = buildEvidenceMatchingReport(db, { claims: [expected] }, [{
    candidates: [candidate({ ...exact, documentRevision: "Rev A" })],
  }]);
  assert.equal(wrongRevision.matches[0].status, "document_identity_unverified");
  assert.equal(wrongRevision.matches[0].identity.documentRevisionMismatch, true);
  const missingHash = buildEvidenceMatchingReport(db, { claims: [expected] }, [{
    candidates: [candidate({ documentId: "doc-spot-rev-b", documentRevision: "Rev B", documentSha256: null })],
  }]);
  assert.equal(missingHash.matches[0].status, "document_identity_unverified");
  assert.equal(missingHash.matches[0].catalogMutationAllowed, false);
  assert.equal(missingHash.policy.automaticApproval, false);
});

test("reports missing evidence for every catalog claim", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, []);
  assert.equal(report.matches[0].status, "no_matching_evidence");
});
test("marks old document evidence as potentially stale", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate({ documentDate: "2020-01-01" })] }], [], Date.parse("2026-11-20"));
  assert.equal(report.matches[0].status, "possible_stale_evidence");
});
test("records only a valid explicit human decision", () => {
  const base = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate()] }]);
  const matchId = base.matches[0].matchId;
  const decisions = [{ matchId, outcome: "supported", evidenceLocator: "PDF p.4, Performance table, row 2", note: "Exact value and model confirmed.", reviewer: "reviewer", reviewedAt: "2026-11-20T10:00:00.000Z" }];
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate()] }], decisions);
  assert.equal(report.matches[0].humanReview.outcome, "supported");
  assert.equal(report.policy.catalogMutated, false);
});
test("keeps ambiguous exact matches visible instead of choosing one", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate(), candidate({ candidateId: "candidate-2" })] }]);
  assert.equal(report.matches.length, 2);
  assert.ok(report.matches.every((item) => item.status === "ambiguous_match"));
});

test("maps every catalog specification label to its normalized field", () => {
  const cases = [
    ["Battery endurance", "runtime"], ["Maximum running speed", "speed"],
    ["Moving speed", "speed"], ["Maximum TCP speed", "speed"],
    ["Robot arm mass", "mass"], ["Robot mass", "mass"],
    ["Standard payload", "payload"], ["Maximum payload", "payload"],
    ["Maximum reach", "reach"], ["Reach to wrist", "reach"],
    ["Reach to flange", "reach"], ["Pose repeatability", "repeatability"],
    ["Axes", "degrees_of_freedom"], ["Height", "height"],
    ["Standing dimensions", "dimensions"], ["Maximum joint torque", "torque"],
  ];
  for (const [specification, expectedField] of cases) {
    const localClaim = { ...claim, specification, value: 1, unit: "" };
    const report = buildEvidenceMatchingReport(db, { claims: [localClaim] }, [{ candidates: [candidate({ field: expectedField, extractedValue: 1, unit: "" })] }]);
    assert.equal(report.matches[0].field, expectedField, specification);
    assert.notEqual(report.matches[0].status, "no_matching_evidence", specification);
  }
});
test("keeps approximate values, ranges and tolerances for human review", () => {
  const ranged = buildEvidenceMatchingReport(db, { claims: [{ ...claim, specification: "Battery endurance", value: "2–4", unit: "h" }] }, [{ candidates: [candidate({ field: "runtime", extractedValue: "2–4", unit: "h", valueQualifier: true })] }]);
  assert.equal(ranged.matches[0].status, "non_scalar_review");
  const tolerance = buildEvidenceMatchingReport(db, { claims: [{ ...claim, specification: "Pose repeatability", value: "±0.03", unit: "mm" }] }, [{ candidates: [candidate({ field: "repeatability", extractedValue: 0.03, unit: "mm", valueQualifier: true })] }]);
  assert.equal(tolerance.matches[0].status, "non_scalar_review");
});
test("boolean table-row qualifier metadata does not block an exact compound value match", () => {
  const compound = "Limit switches on joints 2 and 3; inductive sensors on joint 1; no joint encoders";
  const report = buildEvidenceMatchingReport(
    db,
    { claims: [{ ...claim, specification: "Position reference", value: compound, unit: "" }] },
    [{ candidates: [candidate({ field: "position_reference", extractedValue: compound, unit: "", valueQualifier: true })] }],
  );
  assert.equal(report.matches[0].status, "value_match_unverified");
  assert.equal(report.matches[0].valueComparison, "equal");
  assert.equal(report.matches[0].catalogMutationAllowed, false);
});

test("does not treat evidence without model identity as an exact match", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate({ modelId: null })] }]);
  assert.equal(report.matches[0].status, "model_identity_unverified");
});

test("requires matching units for dimensions and normalizes axis-count labels", () => {
  const dimensionsClaim = { ...claim, specification: "Standing dimensions", value: "70 × 31 × 40", unit: "cm" };
  const dimensionsCandidate = candidate({ field: "dimensions", extractedValue: "70 × 31 × 40", unit: "mm" });
  const dimensionsReport = buildEvidenceMatchingReport(db, { claims: [dimensionsClaim] }, [{ candidates: [dimensionsCandidate] }]);
  assert.equal(dimensionsReport.matches[0].status, "unit_mismatch");
  const axesClaim = { ...claim, specification: "Degrees of freedom", value: 6, unit: "rotating joints" };
  const axesCandidate = candidate({ field: "degrees_of_freedom", extractedValue: 6, unit: "" });
  const axesReport = buildEvidenceMatchingReport(db, { claims: [axesClaim] }, [{ candidates: [axesCandidate] }]);
  assert.equal(axesReport.matches[0].valueComparison, "equal");
});


test("rejects evidence mapped to a different registered source even when model and value match", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate({ sourceId: "src-2" })] }]);
  assert.equal(report.matches[0].status, "source_mismatch");
  assert.equal(report.matches[0].identity.sameSourceId, false);
  assert.equal(report.matches[0].catalogMutationAllowed, false);
});

test("does not treat evidence with missing source identity as an exact match", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate({ sourceId: null })] }]);
  assert.equal(report.matches[0].status, "source_identity_unverified");
});


test("accepts only explicitly declared related source IDs as source lineage", () => {
  const report = buildEvidenceMatchingReport(db, sourceReport, [{ candidates: [candidate({ sourceId: "src-support", relatedSourceIds: ["src-1"] })] }]);
  assert.equal(report.matches[0].status, "value_match_unverified");
  assert.equal(report.matches[0].identity.declaredRelatedSourceMatch, true);
});


test("maps PAROL6 descriptive engineering labels to distinct evidence fields", () => {
  const cases = [
    ["Material", "material"], ["Motors", "motors"], ["Gearing", "gearing"],
    ["Position reference", "position_reference"], ["Brakes", "brakes"],
    ["Power supply", "power_supply"], ["Operating temperature", "operating_temperature"],
    ["Tool connections", "tool_connections"], ["Inputs and outputs", "inputs_outputs"],
    ["PC connection", "pc_connection"], ["Joint ranges", "joint_ranges"],
    ["Joint speed limits", "joint_speed_limits"], ["Tool speed limits", "tool_speed_limits"], ["Speed limits", "speed_limits"],
    ["Buses", "buses"], ["Mounting", "mounting"], ["Controller", "control"],
  ];
  for (const [specification, expectedField] of cases) {
    const localClaim = { ...claim, specification, value: "manufacturer-declared context", unit: "" };
    const localCandidate = candidate({ field: expectedField, extractedValue: "manufacturer-declared context", unit: "", valueQualifier: true });
    const report = buildEvidenceMatchingReport(db, { claims: [localClaim] }, [{ candidates: [localCandidate] }]);
    assert.equal(report.matches[0].field, expectedField, specification);
    assert.equal(report.matches[0].reviewRequired, true, specification);
    assert.equal(report.matches[0].catalogMutationAllowed, false, specification);
  }
});

test("automatically compares exact compound PAROL6 table values while preserving actual qualifiers", () => {
  const cases = [
    ["Payload", "payload", "1 kg near base; 0.5 kg across full workspace; tool included"],
    ["Reach", "reach", "408 mm to flange; 434 mm to standard pneumatic gripper TCP"],
    ["Joint speed limits", "joint_speed_limits", "Python API 132 °/s; Commander 57 °/s"],
    ["Tool speed limits", "tool_speed_limits", "Linear 200 mm/s API; Commander 60 mm/s"],
  ];
  for (const [specification, field, value] of cases) {
    const localClaim = { ...claim, specification, value, unit: "" };
    const localCandidate = candidate({ field, extractedValue: value, unit: "", valueQualifier: true });
    const report = buildEvidenceMatchingReport(db, { claims: [localClaim] }, [{ candidates: [localCandidate] }]);
    assert.equal(report.matches[0].field, field);
    assert.equal(report.matches[0].status, "value_match_unverified");
    assert.equal(report.matches[0].valueComparison, "equal");
    assert.equal(report.matches[0].catalogMutationAllowed, false);
  }
});


test("validates model and configuration identities against the canonical catalog registry", () => {
  const registryDb = {
    schemaVersion: "2.1.0",
    records: [
      { id: "spot", model: "Spot", manufacturerId: "boston-dynamics", configurations: [] },
      { id: "go2", model: "Go2", manufacturerId: "unitree-robotics", configurations: [{ id: "pro", name: "PRO" }] },
    ],
  };
  const run = (localClaim, localCandidate) =>
    buildEvidenceMatchingReport(registryDb, { claims: [localClaim] }, [{ candidates: [localCandidate] }]);

  const valid = run(claim, candidate({ modelName: "Spot" }));
  assert.equal(valid.matches[0].status, "value_match_unverified");
  assert.equal(valid.matches[0].identity.modelRegistryValidated, true);
  assert.equal(valid.matches[0].identity.configurationRegistryValidated, true);

  const unknownModel = run(claim, candidate({ modelId: "spot-v2", modelName: "Spot" }));
  assert.equal(unknownModel.matches[0].status, "model_mismatch");

  const mismatchedModelName = run(claim, candidate({ modelName: "Go2" }));
  assert.equal(mismatchedModelName.matches[0].status, "model_identity_unverified");
  assert.equal(mismatchedModelName.matches[0].identity.candidateModelNameMismatch, true);

  const unknownConfigurationClaim = { ...claim, configurationId: "edu" };
  const unknownConfiguration = run(
    unknownConfigurationClaim,
    candidate({ configurationId: "edu", modelName: "Spot" }),
  );
  assert.equal(unknownConfiguration.matches[0].status, "configuration_identity_unverified");
  assert.equal(unknownConfiguration.matches[0].identity.configurationRegistryValidated, false);
});


test("validates manufacturer identity and manufacturer-to-model registry membership", () => {
  const registryDb = {
    schemaVersion: "2.1.0",
    records: [
      { id: "spot", model: "Spot", manufacturerId: "boston-dynamics", configurations: [] },
      { id: "go2", model: "Go2", manufacturerId: "unitree-robotics", configurations: [] },
    ],
    manufacturers: [
      { id: "boston-dynamics", name: "Boston Dynamics", modelIds: ["spot"] },
      { id: "unitree-robotics", name: "Unitree Robotics", modelIds: ["go2"] },
    ],
  };
  const localClaim = { ...claim, manufacturerId: "boston-dynamics" };
  const run = (localCandidate, dbOverride = registryDb) =>
    buildEvidenceMatchingReport(dbOverride, { claims: [localClaim] }, [{ candidates: [localCandidate] }]);

  const valid = run(candidate({ modelName: "Spot", manufacturerId: "boston-dynamics" }));
  assert.equal(valid.matches[0].status, "value_match_unverified");
  assert.equal(valid.matches[0].identity.modelRegistryValidated, true);

  const missingManufacturer = run(candidate({ modelName: "Spot" }));
  assert.equal(missingManufacturer.matches[0].status, "model_identity_unverified");
  assert.equal(missingManufacturer.matches[0].identity.candidateManufacturerMissing, true);

  const wrongManufacturer = run(candidate({ modelName: "Spot", manufacturerId: "unitree-robotics" }));
  assert.equal(wrongManufacturer.matches[0].status, "model_identity_unverified");
  assert.equal(wrongManufacturer.matches[0].identity.candidateManufacturerMismatch, true);

  const brokenManufacturerIndex = {
    ...registryDb,
    manufacturers: [{ id: "boston-dynamics", name: "Boston Dynamics", modelIds: [] }, registryDb.manufacturers[1]],
  };
  const unindexedModel = run(candidate({ modelName: "Spot" }), brokenManufacturerIndex);
  assert.equal(unindexedModel.matches[0].status, "model_identity_unverified");
  assert.equal(unindexedModel.matches[0].identity.candidateManufacturerRegistryInvalid, true);
});
