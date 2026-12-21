import test from "node:test";
import assert from "node:assert/strict";
import { buildPdfIntelligenceBatches } from "../ai/pdf-intelligence-batch-builder.mjs";

const identity = {
  jobId: "123e4567-e89b-12d3-a456-426614174000",
  sourceId: "src-0001",
  documentId: "doc-0042",
  documentSha256: "a".repeat(64),
};

test("builds stable two-page batches with exact source and document identity", () => {
  const pages = Array.from({ length: 5 }, (_, index) => ({
    pageNumber: index + 1, text: "Technical page " + (index + 1),
  }));
  const batches = buildPdfIntelligenceBatches({ identity, pages });
  assert.deepEqual(batches.map(item => item.batchId), [
    "doc-0042:p1-2", "doc-0042:p3-4", "doc-0042:p5-5",
  ]);
  assert.deepEqual(batches.map(item => item.pages.length), [2, 2, 1]);
  assert.equal(batches[1].pages[0].pageNumber, 3);
  assert.equal(batches[1].sha256, identity.documentSha256);
  assert.equal(batches[1].factualVerification, false);
  assert.equal(batches[1].publication, false);
});

test("rejects invalid identity, page gaps, too many pages and oversized page text", () => {
  assert.throws(() => buildPdfIntelligenceBatches({ identity: { ...identity, sourceId: "unknown" }, pages: [{ pageNumber: 1, text: "x" }] }), /IDENTITY_INVALID/);
  assert.throws(() => buildPdfIntelligenceBatches({ identity, pages: [{ pageNumber: 2, text: "x" }] }), /PAGE_INVALID/);
  assert.throws(() => buildPdfIntelligenceBatches({ identity, pages: Array.from({ length: 11 }, (_, i) => ({ pageNumber: i + 1, text: "x" })) }), /PAGE_COUNT_OUT_OF_BOUNDS/);
  assert.throws(() => buildPdfIntelligenceBatches({ identity, pages: [{ pageNumber: 1, text: "x".repeat(12_001) }] }), /PAGE_INVALID/);
  assert.throws(() => buildPdfIntelligenceBatches({ identity, pages: [{ pageNumber: 1, text: " " }] }), /TEXT_EMPTY/);
});

test("rejects page pairs that exceed the bounded provider payload size", () => {
  assert.throws(() => buildPdfIntelligenceBatches({
    identity,
    pages: [{ pageNumber: 1, text: "x".repeat(7_000) }, { pageNumber: 2, text: "y".repeat(6_000) }],
  }), /BATCH_SIZE_EXCEEDED/);
});
