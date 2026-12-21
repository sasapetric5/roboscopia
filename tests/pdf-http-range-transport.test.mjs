import test from "node:test";
import assert from "node:assert/strict";
import { createBoundedPdfHttpRangeTransport } from "../worker/pdf-http-range-transport.mjs";

class FakePdfDataRangeTransport {
  constructor(length, initialData, progressiveDone) {
    this.length = length;
    this.initialData = initialData;
    this.progressiveDone = progressiveDone;
    this.received = [];
  }
  onDataRange(begin, data) {
    this.received.push({ begin, data: Array.from(data) });
  }
}

function createTransport(fetchImpl, overrides = {}) {
  return createBoundedPdfHttpRangeTransport({
    PDFDataRangeTransport: FakePdfDataRangeTransport,
    url: "https://docs.example/manual.pdf",
    expectedHost: "docs.example",
    totalBytes: 8,
    etag: '"v1"',
    rangeChunkSize: 4,
    fetchImpl,
    ...overrides,
  });
}

function rangeResponse(begin, end, total, body, headers = {}) {
  return new Response(Uint8Array.from(body), {
    status: 206,
    headers: {
      "content-range": `bytes ${begin}-${end - 1}/${total}`,
      "content-type": "application/pdf",
      etag: '"v1"',
      ...headers,
    },
  });
}

test("requests one exact byte range and delivers it to PDF.js", async () => {
  let request;
  const transport = createTransport(async (url, options) => {
    request = { url: url.toString(), options };
    return rangeResponse(0, 4, 8, [37, 80, 68, 70]);
  });

  await transport.requestDataRange(0, 4);
  await transport.whenIdle();

  assert.equal(transport.length, 8);
  assert.equal(transport.progressiveDone, false);
  assert.equal(request.url, "https://docs.example/manual.pdf");
  assert.equal(request.options.headers.range, "bytes=0-3");
  assert.equal(request.options.headers["if-range"], '"v1"');
  assert.deepEqual(transport.received, [{ begin: 0, data: [37, 80, 68, 70] }]);
  assert.equal(transport.receivedBytes, 4);
});

test("deduplicates an identical completed range without another HTTP request", async () => {
  let calls = 0;
  const transport = createTransport(async () => {
    calls += 1;
    return rangeResponse(0, 4, 8, [37, 80, 68, 70]);
  });

  await transport.requestDataRange(0, 4);
  await transport.requestDataRange(0, 4);
  await transport.whenIdle();

  assert.equal(calls, 1);
  assert.equal(transport.requestCount, 1);
});

test("rejects changed document validators before delivering bytes", async () => {
  const transport = createTransport(async () => rangeResponse(
    0, 4, 8, [37, 80, 68, 70], { etag: '"v2"' },
  ));

  await assert.rejects(transport.requestDataRange(0, 4),
    error => error.code === "PDF_RANGE_RESPONSE_VALIDATION_FAILED");
  await assert.rejects(transport.whenIdle(),
    error => error.code === "PDF_RANGE_RESPONSE_VALIDATION_FAILED");
  assert.deepEqual(transport.received, []);
});

test("rejects ignored ranges and cancels a full-response body", async () => {
  let cancelled = false;
  const transport = createTransport(async () => ({
    status: 200,
    url: "https://docs.example/manual.pdf",
    headers: new Headers(),
    body: { async cancel() { cancelled = true; } },
  }));

  await assert.rejects(transport.requestDataRange(0, 4),
    error => error.code === "PDF_RANGE_REPRESENTATION_CHANGED_OR_RANGE_IGNORED");
  assert.equal(cancelled, true);
  assert.deepEqual(transport.received, []);
});

test("routes invalid PDF.js ranges through the failure handler", async () => {
  const transport = createTransport(async () => rangeResponse(0, 4, 8, [37, 80, 68, 70]));
  let failureCode = null;
  transport.setFailureHandler(error => { failureCode = error.code; });

  await assert.rejects(transport.requestDataRange(1, 5),
    error => error.code === "PDF_RANGE_REQUEST_BOUNDS_INVALID");
  assert.equal(failureCode, "PDF_RANGE_REQUEST_BOUNDS_INVALID");
  await assert.rejects(transport.whenIdle(),
    error => error.code === "PDF_RANGE_REQUEST_BOUNDS_INVALID");
});

test("rejects malformed, unaligned, overlapping and out-of-document ranges", async () => {
  const invalidRequests = [[1, 5], [0, 9], [0, 8]];
  for (const [begin, end] of invalidRequests) {
    const transport = createTransport(async () => rangeResponse(0, 4, 8, [37, 80, 68, 70]));
    await assert.rejects(transport.requestDataRange(begin, end),
      error => error.code === "PDF_RANGE_REQUEST_BOUNDS_INVALID");
  }

  const transport = createTransport(async () => rangeResponse(0, 4, 8, [37, 80, 68, 70]));
  await transport.requestDataRange(0, 4);
  await assert.rejects(transport.requestDataRange(0, 8),
    error => error.code === "PDF_RANGE_REQUEST_BOUNDS_INVALID");
});

test("requires a stable validator and enforces a cumulative byte budget", async () => {
  assert.throws(() => createTransport(async () => rangeResponse(0, 4, 8, [1, 2, 3, 4]), {
    etag: null,
    lastModified: null,
  }), error => error.code === "PDF_RANGE_VALIDATOR_REQUIRED");

  const transport = createTransport(async (url, options) => {
    const begin = Number(/bytes=(\\d+)-/.exec(options.headers.range)[1]);
    return begin === 0
      ? rangeResponse(0, 4, 8, [37, 80, 68, 70])
      : rangeResponse(4, 8, 8, [45, 49, 46, 55]);
  }, { maxTotalBytes: 4 });

  await transport.requestDataRange(0, 4);
  await assert.rejects(transport.requestDataRange(4, 8),
    error => error.code === "PDF_RANGE_BYTE_BUDGET_EXCEEDED");
});
