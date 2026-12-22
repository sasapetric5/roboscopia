import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { hashPdfByCompleteRangeSweep } from "../worker/pdf-complete-range-sweep.mjs";

const URL = "https://docs.example.test/manual.pdf";
const ETAG = '"rev-1"';
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const pdfBytes = () => Uint8Array.from([
  0x25,0x50,0x44,0x46,0x2d,0x31,0x2e,0x37,0x0a,1,2,3,4,5,6,7,8,9,10,
]);

function response(bytes, begin, total, overrides = {}) {
  const end = begin + bytes.length - 1;
  const headers = new Headers({
    "content-range": `bytes ${begin}-${end}/${total}`,
    "content-length": String(bytes.length),
    "content-type": "application/pdf",
    "etag": ETAG,
    ...overrides.headers,
  });
  return new Response(new ReadableStream({
    start(controller) {
      const split = Math.max(1, Math.floor(bytes.length / 2));
      controller.enqueue(bytes.subarray(0, split));
      if (split < bytes.length) controller.enqueue(bytes.subarray(split));
      controller.close();
    },
  }), { status: overrides.status ?? 206, headers });
}

function fixtureFetch(bytes, mutate) {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const match = /^bytes=(\d+)-(\d+)$/.exec(init.headers.range);
    const begin = Number(match[1]), end = Number(match[2]) + 1;
    calls.push({ begin, end, headers: init.headers });
    const part = bytes.subarray(begin, end);
    return mutate ? mutate(response(part, begin, bytes.length), { begin, end, part, calls }) :
      response(part, begin, bytes.length);
  };
  return { fetchImpl, calls };
}

const input = () => ({
  url: URL, expectedHost: "docs.example.test", totalBytes: 19,
  etag: ETAG, rangeChunkSize: 7, maxRequests: 3, maxBytes: 19,
  fetchImpl: undefined,
});

test("complete range sweep hashes every byte once in ascending contiguous ranges", async () => {
  const bytes = pdfBytes();
  const { fetchImpl, calls } = fixtureFetch(bytes);
  let progress;
  const result = await hashPdfByCompleteRangeSweep({
    ...input(), fetchImpl, onProgress: value => { progress = value; },
  });
  assert.equal(result.sha256, digest(bytes));
  assert.equal(result.byteLength, bytes.length);
  assert.equal(result.rangeCount, 3);
  assert.equal(result.coverageComplete, true);
  assert.deepEqual(calls.map(call => [call.begin, call.end]), [[0,7],[7,14],[14,19]]);
  assert.ok(calls.every(call => call.headers["if-range"] === ETAG));
  assert.equal(progress.receivedBytes, bytes.length);
});

test("sweep fails closed if server ignores Range", async () => {
  const bytes = pdfBytes();
  const { fetchImpl } = fixtureFetch(bytes, () => new Response(bytes, { status: 200 }));
  await assert.rejects(hashPdfByCompleteRangeSweep({ ...input(), fetchImpl }),
    error => error.code === "PDF_SWEEP_RANGE_IGNORED_OR_REPRESENTATION_CHANGED");
});

test("sweep rejects changed validator and incorrect Content-Range", async () => {
  const bytes = pdfBytes();
  const changed = fixtureFetch(bytes, res => {
    const body = res.body;
    return new Response(body, { status: 206, headers: {
      "content-range": "bytes 0-6/19", "content-length": "7",
      "content-type": "application/pdf", etag: '"rev-2"',
    }});
  });
  await assert.rejects(hashPdfByCompleteRangeSweep({ ...input(), fetchImpl: changed.fetchImpl }),
    error => error.code === "PDF_SWEEP_RANGE_RESPONSE_INVALID");
});

test("sweep rejects short and overflowing range bodies", async () => {
  const bytes = pdfBytes();
  const expectedHeaders = begin => ({
    headers: {
      "content-range": `bytes ${begin}-${begin + 6}/19`,
      "content-length": "7",
    },
  });
  const short = fixtureFetch(bytes, (_res, { begin, part }) =>
    response(part.subarray(0, part.length - 1), begin, bytes.length, expectedHeaders(begin)));
  await assert.rejects(hashPdfByCompleteRangeSweep({ ...input(), fetchImpl: short.fetchImpl }),
    error => error.code === "PDF_SWEEP_RANGE_BODY_LENGTH_INVALID");

  const overflow = fixtureFetch(bytes, (_res, { begin, part }) => {
    const extra = new Uint8Array(part.length + 1); extra.set(part); extra[extra.length - 1] = 9;
    return response(extra, begin, bytes.length, expectedHeaders(begin));
  });
  await assert.rejects(hashPdfByCompleteRangeSweep({ ...input(), fetchImpl: overflow.fetchImpl }),
    error => error.code === "PDF_SWEEP_RANGE_BODY_LENGTH_INVALID");
});

test("sweep validates bounds, host, validator and request budget before fetching", async () => {
  const bytes = pdfBytes();
  const { fetchImpl, calls } = fixtureFetch(bytes);
  await assert.rejects(hashPdfByCompleteRangeSweep({
    ...input(), fetchImpl, expectedHost: "evil.example.test",
  }), error => error.code === "PDF_SWEEP_CONFIG_INVALID");
  await assert.rejects(hashPdfByCompleteRangeSweep({
    ...input(), fetchImpl, etag: 'W/"weak"', lastModified: undefined,
  }), error => error.code === "PDF_SWEEP_VALIDATOR_REQUIRED");
  await assert.rejects(hashPdfByCompleteRangeSweep({
    ...input(), fetchImpl, maxRequests: 2,
  }), error => error.code === "PDF_SWEEP_CONFIG_INVALID");
  assert.equal(calls.length, 0);
});

test("sweep rejects an invalid complete PDF signature split across chunks", async () => {
  const bytes = pdfBytes();
  bytes[4] = 0x58;
  const { fetchImpl } = fixtureFetch(bytes);
  await assert.rejects(hashPdfByCompleteRangeSweep({ ...input(), fetchImpl }),
    error => error.code === "PDF_SWEEP_PDF_SIGNATURE_INVALID");
});

test("sweep rejects missing and unsupported content types", async () => {
  const bytes = pdfBytes();
  for (const contentType of [null, "text/html"]) {
    const { fetchImpl } = fixtureFetch(bytes, res => {
      const headers = new Headers(res.headers);
      headers.delete("content-type");
      if (contentType) headers.set("content-type", contentType);
      return new Response(res.body, { status: 206, headers });
    });
    await assert.rejects(hashPdfByCompleteRangeSweep({ ...input(), fetchImpl }),
      error => error.code === "PDF_SWEEP_RANGE_RESPONSE_INVALID");
  }
});

test("sweep validates PDF signature even when it spans separate Range requests", async () => {
  const bytes = pdfBytes();
  bytes[4] = 0x58;
  const { fetchImpl } = fixtureFetch(bytes);
  await assert.rejects(hashPdfByCompleteRangeSweep({
    ...input(), fetchImpl, rangeChunkSize: 2, maxRequests: 10,
  }), error => error.code === "PDF_SWEEP_PDF_SIGNATURE_INVALID");
});
