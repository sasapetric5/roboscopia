import test from "node:test";
import assert from "node:assert/strict";
import { validateParol6AtomEvidence } from "../scripts/parol6-atom-evidence-validator.mjs";

const atom = {
  atomId: "parol6-02-01",
  specification: "reach_to_flange",
  value: 408,
  unit: "mm",
  qualifier: "Measured from axis of joint 1; flange endpoint",
};
const expected = { documentSha256: "abc123", sourceId: "src-0020", modelId: "parol6-pilot", allowedPages: [53] };
const candidate = (overrides = {}) => ({
  candidateId: "c-1",
  atomSpecification: "reach_to_flange",
  extractedValue: 408,
  unit: "mm",
  evidenceQuote: "Reach 408 mm to flange measured from axis of joint 1",
  evidenceLocator: { page: 53, line: 12 },
  documentSha256: "abc123",
  sourceId: "src-0020",
  modelId: "parol6-pilot",
  ...overrides,
});

test("accepts exact atom value, unit, material qualifier and registered page as unverified", () => {
  const result = validateParol6AtomEvidence(atom, candidate(), expected);
  assert.equal(result.status, "located_unverified");
  assert.equal(result.factualVerification, "not_performed");
  assert.equal(result.publicationEligible, false);
});

test("rejects wrong numeric value even when field and page match", () => {
  const result = validateParol6AtomEvidence(atom, candidate({ extractedValue: 434, evidenceQuote: "Reach 434 mm to flange" }), expected);
  assert.equal(result.status, "rejected");
  assert.ok(result.reasons.includes("VALUE_MISMATCH"));
});

test("rejects wrong unit even when numeric value matches", () => {
  const result = validateParol6AtomEvidence(atom, candidate({ unit: "cm", evidenceQuote: "Reach 408 cm to flange" }), expected);
  assert.equal(result.status, "rejected");
  assert.ok(result.reasons.includes("UNIT_MISMATCH"));
});

test("rejects a same-field quote with the wrong endpoint qualifier", () => {
  const result = validateParol6AtomEvidence(atom, candidate({ evidenceQuote: "Reach 408 mm to standard pneumatic gripper TCP" }), expected);
  assert.equal(result.status, "rejected");
  assert.ok(result.reasons.includes("QUALIFIER_NOT_SUPPORTED_BY_QUOTE"));
});

test("rejects a candidate on a different page despite matching value", () => {
  const result = validateParol6AtomEvidence(atom, candidate({ evidenceLocator: { page: 54, line: 3 } }), expected);
  assert.equal(result.status, "rejected");
  assert.ok(result.reasons.includes("PAGE_OUTSIDE_CLAIM_LOCATOR"));
});

test("rejects document, source and model identity mismatches", () => {
  const result = validateParol6AtomEvidence(atom, candidate({ documentSha256: "wrong", sourceId: "src-other", modelId: "other-model" }), expected);
  assert.ok(result.reasons.includes("DOCUMENT_HASH_MISMATCH"));
  assert.ok(result.reasons.includes("SOURCE_ID_MISMATCH"));
  assert.ok(result.reasons.includes("MODEL_ID_MISMATCH"));
});


test("rejects a quote where the expected number appears only as a substring of a larger number", () => {
  const result = validateParol6AtomEvidence(atom, candidate({
    evidenceQuote: "Maximum reach is 1408 mm to flange",
  }), expected);
  assert.equal(result.status, "rejected");
  assert.ok(result.reasons.includes("QUOTE_DOES_NOT_CONTAIN_VALUE_AND_UNIT"));
});

test("accepts a decimal-formatted exact value without accepting a numeric substring", () => {
  const result = validateParol6AtomEvidence(atom, candidate({
    evidenceQuote: "Reach 408.0 mm to flange measured from axis of joint 1",
  }), expected);
  assert.equal(result.status, "located_unverified");
});

test("rejects a unit embedded in a longer unit token", () => {
  const result = validateParol6AtomEvidence(atom, candidate({
    evidenceQuote: "Reach 408 mmol to flange",
  }), expected);
  assert.equal(result.status, "rejected");
  assert.ok(result.reasons.includes("QUOTE_DOES_NOT_CONTAIN_VALUE_AND_UNIT"));
});

test("fails closed when the allowed-page policy is missing", () => {
  const { allowedPages, ...incompletePolicy } = expected;
  const result = validateParol6AtomEvidence(atom, candidate(), incompletePolicy);
  assert.equal(result.status, "rejected");
  assert.ok(result.reasons.includes("PAGE_POLICY_MISSING"));
});

test("requires qualifier tokens as whole words rather than substrings", () => {
  const result = validateParol6AtomEvidence(atom, candidate({
    evidenceQuote: "Reach 408 mm to flanged TCP assembly",
  }), expected);
  assert.equal(result.status, "rejected");
  assert.ok(result.reasons.includes("QUALIFIER_NOT_SUPPORTED_BY_QUOTE"));
});


test("rejects ambiguous three-digit decimal/grouping notation instead of guessing", () => {
  const fractionalAtom = { ...atom, value: 1.234 };
  const result = validateParol6AtomEvidence(fractionalAtom, candidate({
    extractedValue: 1.234,
    evidenceQuote: "Reach 1,234 mm to flange",
  }), expected);
  assert.equal(result.status, "rejected");
  assert.ok(result.reasons.includes("QUOTE_DOES_NOT_CONTAIN_VALUE_AND_UNIT"));
});
