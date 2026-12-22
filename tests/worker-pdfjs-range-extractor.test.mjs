import test from "node:test";
import assert from "node:assert/strict";
import { extractPdfTextFromRanges } from "../worker/pdfjs-range-extractor.mjs";

class FakeRangeTransport {
  constructor(length, initialData, progressiveDone) {
    this.length = length;
    this.initialData = initialData;
    this.progressiveDone = progressiveDone;
    this.rangeListeners = [];
    this.ready = false;
  }
  addRangeListener(listener) { this.rangeListeners.push(listener); }
  transportReady(listener) {
    this.ready = true;
    this.listener = listener;
  }
  onDataRange(begin, chunk) {
    if (typeof this.listener === "function") this.listener({ type: "range", begin, chunk });
    for (const listener of this.rangeListeners) listener(begin, chunk);
  }
}

const validResponse = (begin, end, body, etag = '"v1"') => new Response(body, {
  status: 206,
  headers: {
    "content-range": `bytes ${begin}-${end - 1}/8`,
    "content-length": String(end - begin),
    "content-type": "application/pdf",
    etag,
  },
});

function makeOptions(fetchImpl) {
  return {
    url: "https://docs.example.test/manual.pdf",
    expectedHost: "docs.example.test",
    totalBytes: 8,
    etag: '"v1"',
    rangeChunkSize: 4,
    maxTotalBytes: 8,
    fetchImpl,
  };
}

test("connects the bounded transport to PDF.js range loading and extracts pages", async () => {
  let loadingOptions;
  let destroyed = false;
  const result = await extractPdfTextFromRanges(makeOptions(async (_url, request) => {
    const begin = Number(/^bytes=(\d+)-/.exec(request.headers.range)[1]);
    const end = begin + 4;
    return validResponse(begin, end, new Uint8Array([37, 80, 68, 70]));
  }), {
    PDFDataRangeTransportImpl: FakeRangeTransport,
    getDocumentImpl: options => {
      loadingOptions = options;
      return {
        promise: (async () => {
          await Promise.resolve();
          options.range.transportReady(() => {});
          options.range.addRangeListener(() => {});
          assert.equal(options.range.ready, true);
          await options.range.requestDataRange(0, 4);
          return {
            numPages: 1,
            async getPage() {
              return {
                async getTextContent() { return { items: [{ str: "Synthetic page" }] }; },
                cleanup() {},
              };
            },
            async destroy() {},
          };
        })(),
        async destroy() { destroyed = true; },
      };
    },
  });

  assert.equal(loadingOptions.range.progressiveDone, false);
  assert.equal(loadingOptions.disableStream, true);
  assert.equal(loadingOptions.disableAutoFetch, true);
  assert.equal(result.transport, "bounded-http-range");
  assert.equal(result.pageCount, 1);
  assert.equal(result.pages[0].text, "Synthetic page");
  assert.equal(result.range.requestCount, 1);
  assert.equal(result.policy.wholeDocumentSha256Verified, false);
  assert.equal(result.policy.publication, false);
  assert.equal(destroyed, false);
});

test("destroys the PDF.js loading task when a range response is ignored", async () => {
  let destroyed = false;
  await assert.rejects(extractPdfTextFromRanges(makeOptions(async () => new Response(
    new Uint8Array([37, 80, 68, 70]), { status: 200 },
  )), {
    PDFDataRangeTransportImpl: FakeRangeTransport,
    getDocumentImpl: options => ({
      promise: (async () => {
        await Promise.resolve();
        options.range.transportReady(() => {});
        options.range.addRangeListener(() => {});
        assert.equal(options.range.ready, true);
        await options.range.requestDataRange(0, 4);
        throw new Error("parser should not continue");
      })(),
      async destroy() { destroyed = true; },
    }),
  }), error => error.code === "PDF_RANGE_REPRESENTATION_CHANGED_OR_RANGE_IGNORED");
  assert.equal(destroyed, true);
});
