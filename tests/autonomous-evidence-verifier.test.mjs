import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyEvidenceCandidate } from "../scripts/autonomous-evidence-verifier.mjs";

const bytes = new TextEncoder().encode("PAROL6 source fixture");
const hash = createHash("sha256").update(bytes).digest("hex");
const document = {
  bytes, sha256: hash, documentId: "parol6-manual", sourceId: "manufacturer-doc",
  pages: [{ page: 53, text: "Payload       1 kg\nReach         900 mm\nWeight        12 kg" }],
};
const candidate = {
  documentSha256: hash, documentId: "parol6-manual", sourceId: "manufacturer-doc",
  field: "payload", fieldLabel: "Payload", extractedValue: "1 kg",
  evidenceQuote: "Payload | 1 kg", evidenceLocator: { page: 53, line: 1 },
  modelId: "parol6", configurationId: null,
};

test("verifies exact document hash, page quote, label and value", () => {
  const result = verifyEvidenceCandidate({ candidate, document });
  assert.equal(result.status, "verified");
  assert.equal(result.factualVerificationPerformed, true);
  assert.equal(result.automaticApproval, false);
  assert.equal(result.publicationEligible, false);
});

test("rejects document hash mismatch", () => {
  const result = verifyEvidenceCandidate({ candidate: { ...candidate, documentSha256: "0".repeat(64) }, document });
  assert.equal(result.status, "contradicted");
  assert.ok(result.reasonCodes.includes("CANDIDATE_DOCUMENT_HASH_MISMATCH"));
});

test("does not verify a quote absent from the registered page", () => {
  const result = verifyEvidenceCandidate({ candidate: { ...candidate, evidenceQuote: "Payload | 99 kg" }, document });
  assert.notEqual(result.status, "verified");
});

test("does not verify an incorrect extracted value", () => {
  const result = verifyEvidenceCandidate({ candidate: { ...candidate, extractedValue: "2 kg" }, document });
  assert.equal(result.status, "contradicted");
  assert.ok(result.reasonCodes.includes("EXTRACTED_VALUE_NOT_IN_LABEL_ROW"));
});

test("holds candidates when page text is unavailable", () => {
  const result = verifyEvidenceCandidate({ candidate, document: { ...document, pages: [] } });
  assert.equal(result.status, "insufficient_evidence");
  assert.ok(result.reasonCodes.includes("SOURCE_PAGE_UNAVAILABLE"));
});

test("accepts a value wrapped onto the following PDF text line", () => {
  const wrapped = { ...document, pages: [{ page: 53, text: "Payload\n              1 kg" }] };
  const result = verifyEvidenceCandidate({ candidate, document: wrapped });
  assert.equal(result.status, "verified");
});

test("does not silently choose between repeated field labels", () => {
  const repeated = { ...document, pages: [{ page: 53, text: "Payload       1 kg\nPayload       2 kg" }] };
  const result = verifyEvidenceCandidate({ candidate, document: repeated });
  assert.equal(result.status, "contradicted");
  assert.ok(result.reasonCodes.includes("FIELD_LABEL_AMBIGUOUS"));
});

test("never grants publication or catalog mutation", () => {
  const result = verifyEvidenceCandidate({ candidate, document });
  assert.equal(result.publicationEligible, false);
  assert.equal(result.catalogMutationAllowed, false);
  assert.equal(result.catalogMutated, false);
});
