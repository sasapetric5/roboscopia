import test from "node:test";
import assert from "node:assert/strict";
import { extractPdfTextFromBytes, PDFJS_LIMITS } from "../worker/pdfjs-text-extractor.mjs";

const pdfBytes = () => new TextEncoder().encode("%PDF-1.7\nfixture");

function parser({ pages = ["page one", "page two"], maxPages = pages.length } = {}) {
  const calls = { options: null, cleaned: [], destroyed: false };
  const getDocumentImpl = options => {
    calls.options = options;
    return { promise: Promise.resolve({
      numPages: maxPages,
      async getPage(number) {
        return {
          async getTextContent() {
            return { items: [{ str: pages[number - 1] || "" }] };
          },
          cleanup() { calls.cleaned.push(number); },
        };
      },
      async destroy() { calls.destroyed = true; },
    }) };
  };
  return { calls, getDocumentImpl };
}

test("extracts page-preserving text and keeps all approval/publication flags false", async () => {
  const mock = parser();
  const result = await extractPdfTextFromBytes(pdfBytes(), { getDocumentImpl: mock.getDocumentImpl });
  assert.equal(result.parser, "pdfjs-serverless");
  assert.equal(result.pageCount, 2);
  assert.deepEqual(result.pages, [
    { pageNumber: 1, text: "page one" },
    { pageNumber: 2, text: "page two" },
  ]);
  assert.ok(result.text.includes("[PAGE 1]\npage one"));
  assert.ok(result.text.includes("[PAGE 2]\npage two"));
  assert.equal(result.policy.ocr, false);
  assert.equal(result.policy.factualVerification, false);
  assert.equal(result.policy.catalogMutation, false);
  assert.equal(result.policy.publication, false);
  assert.equal(mock.calls.destroyed, true);
  assert.deepEqual(mock.calls.cleaned, [1, 2]);
  assert.equal(mock.calls.options.isEvalSupported, false);
  assert.equal(mock.calls.options.disableFontFace, true);
});

test("rejects invalid type, size and PDF signature before invoking parser", async () => {
  let called = false;
  const getDocumentImpl = () => { called = true; throw new Error("must not run"); };
  await assert.rejects(extractPdfTextFromBytes("not bytes", { getDocumentImpl }), {
    code: "PDF_BYTES_MUST_BE_UINT8ARRAY",
  });
  await assert.rejects(extractPdfTextFromBytes(new Uint8Array(7), { getDocumentImpl }), {
    code: "PDF_SIZE_OUT_OF_BOUNDS",
  });
  await assert.rejects(extractPdfTextFromBytes(new TextEncoder().encode("NOTPDF!!"), { getDocumentImpl }), {
    code: "PDF_SIGNATURE_INVALID",
  });
  assert.equal(called, false);
});

test("rejects PDFs above the page limit and always destroys parsed documents", async () => {
  const mock = parser({ pages: [], maxPages: PDFJS_LIMITS.maxPages + 1 });
  await assert.rejects(extractPdfTextFromBytes(pdfBytes(), { getDocumentImpl: mock.getDocumentImpl }), {
    code: "PDF_PAGE_COUNT_OUT_OF_BOUNDS",
  });
  assert.equal(mock.calls.destroyed, true);
});

test("rejects extracted text above the character budget and cleans up the page", async () => {
  const mock = parser({ pages: ["x".repeat(PDFJS_LIMITS.maxTextChars + 1)] });
  await assert.rejects(extractPdfTextFromBytes(pdfBytes(), { getDocumentImpl: mock.getDocumentImpl }), {
    code: "PDF_EXTRACTED_TEXT_TOO_LARGE",
  });
  assert.deepEqual(mock.calls.cleaned, [1]);
  assert.equal(mock.calls.destroyed, true);
});

test("normalizes parser failures without leaking document content", async () => {
  const getDocumentImpl = () => ({ promise: Promise.reject(new Error("sensitive parser detail")) });
  await assert.rejects(extractPdfTextFromBytes(pdfBytes(), { getDocumentImpl }), {
    code: "PDF_TEXT_EXTRACTION_FAILED",
    message: "PDF_TEXT_EXTRACTION_FAILED",
  });
});
