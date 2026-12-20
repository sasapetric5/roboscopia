import test from "node:test";
import assert from "node:assert/strict";
import {
  createPdfIntelligenceBatches,
  buildPdfIntelligenceProviderRequest,
  validatePdfIntelligenceClaims
} from "../ai/pdf-intelligence-adapter.mjs";

const sha256 = "a".repeat(64);
const document = {
  documentId: "doc-0042",
  sourceId: "src-0001",
  sha256,
  pages: [
    { pageNumber: 1, text: "Robot payload: 14 kg. Maximum speed: 1.6 m/s." },
    { pageNumber: 2, text: "Repeatability: ±0.03 mm." },
    { pageNumber: 3, text: "Controller: Model X." }
  ]
};

test("PDF text is split into deterministic page-preserving bounded batches", () => {
  const batches = createPdfIntelligenceBatches(document, { maxPagesPerBatch: 2, maxCharsPerBatch: 100 });
  assert.equal(batches.length, 2);
  assert.equal(batches[0].batchId, "doc-0042:p1-2");
  assert.deepEqual(batches[0].pages.map(x => x.pageNumber), [1, 2]);
  assert.deepEqual(batches[1].pages.map(x => x.pageNumber), [3]);
  assert.equal(batches[0].sha256, sha256);
  assert.equal(batches[0].publication, false);
});

test("oversized individual pages fail instead of being silently truncated", () => {
  assert.throws(() => createPdfIntelligenceBatches({
    ...document, pages: [{ pageNumber: 1, text: "x".repeat(17_000) }]
  }), /PDF_INTELLIGENCE_PAGE_EXCEEDS_BATCH_LIMIT/);
});

test("batching rejects invalid identity, hash, ordering and document bounds", () => {
  assert.throws(() => createPdfIntelligenceBatches({ ...document, sha256: "not-a-hash" }), /PDF_INTELLIGENCE_SHA256_INVALID/);
  assert.throws(() => createPdfIntelligenceBatches({ ...document, pages: [{ pageNumber: 2, text: "B" }, { pageNumber: 1, text: "A" }] }), /PDF_INTELLIGENCE_PAGE_ORDER_INVALID/);
  assert.throws(() => createPdfIntelligenceBatches({ ...document, documentId: "../bad" }), /PDF_INTELLIGENCE_DOCUMENT_ID_INVALID/);
  assert.throws(() => createPdfIntelligenceBatches(document, { maxPagesPerBatch: 5 }), /PDF_INTELLIGENCE_BATCH_LIMIT_INVALID/);
});

test("provider request binds exact document provenance and remains no-network", () => {
  const batch = createPdfIntelligenceBatches(document)[0];
  const request = buildPdfIntelligenceProviderRequest({
    credentialId: "gemini-1", modelId: "gemini-flash-latest", batch
  });
  assert.equal(request.taskFamily, "pdf_locator_extraction");
  assert.equal(request.documentId, document.documentId);
  assert.equal(request.sourceId, document.sourceId);
  assert.equal(request.documentSha256, sha256);
  assert.equal(request.networkRequestsPerformed, 0);
  assert.equal(request.credentialsRead, false);
  assert.equal(request.executionAuthorized, false);
  assert.equal(request.publication, false);
  assert.ok(request.body.contents[0].parts[0].text.includes("Robot payload"));
});

test("OpenRouter PDF analysis remains restricted to the free alias", () => {
  const batch = createPdfIntelligenceBatches(document)[0];
  assert.throws(() => buildPdfIntelligenceProviderRequest({
    credentialId: "openrouter-1", modelId: "vendor/paid", batch
  }), /OPENROUTER_FREE_MODEL_ONLY/);
});

test("only exact source quotes on exact pages become unverified candidates", () => {
  const batch = createPdfIntelligenceBatches(document)[0];
  const result = validatePdfIntelligenceClaims({
    batch,
    responseText: JSON.stringify({ claims: [{
      subject: "Robot", attribute: "payload", value: "14", unit: "kg",
      pageNumber: 1, quote: "Robot payload: 14 kg"
    }] })
  });
  assert.equal(result.status, "candidates_ready_for_review");
  assert.equal(result.candidates[0].documentSha256, sha256);
  assert.equal(result.candidates[0].locator.pageNumber, 1);
  assert.equal(result.candidates[0].status, "candidate_for_review");
  assert.equal(result.candidates[0].verificationStatus, "unverified");
  assert.equal(result.candidates[0].publicDisplayRightsGranted, false);
  assert.equal(result.publication, false);
});

test("invented, cross-page and invalid locators are rejected", () => {
  const batch = createPdfIntelligenceBatches(document)[0];
  const claim = { subject: "Robot", attribute: "payload", value: "14", unit: "kg", pageNumber: 1, quote: "14 kg" };
  assert.throws(() => validatePdfIntelligenceClaims({
    batch, responseText: JSON.stringify({ claims: [{ ...claim, quote: "Payload is 99 kg" }] })
  }), /PDF_INTELLIGENCE_LOCATOR_QUOTE_NOT_IN_SOURCE/);
  assert.throws(() => validatePdfIntelligenceClaims({
    batch, responseText: JSON.stringify({ claims: [{ ...claim, pageNumber: 99 }] })
  }), /PDF_INTELLIGENCE_LOCATOR_PAGE_INVALID/);
});

test("empty, malformed and excessive AI outputs fail safely", () => {
  const batch = createPdfIntelligenceBatches(document)[0];
  assert.equal(validatePdfIntelligenceClaims({ batch, responseText: '{"claims":[]}' }).status, "no_claims_found");
  assert.throws(() => validatePdfIntelligenceClaims({ batch, responseText: "not json" }), /PDF_INTELLIGENCE_RESPONSE_JSON_INVALID/);
  assert.throws(() => validatePdfIntelligenceClaims({
    batch, responseText: JSON.stringify({ claims: Array.from({ length: 101 }, () => ({})) })
  }), /PDF_INTELLIGENCE_CLAIMS_INVALID/);
});
