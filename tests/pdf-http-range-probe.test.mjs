import test from "node:test";
import assert from "node:assert/strict";
import { probePdfHttpRangeSupport } from "../worker/pdf-http-range-probe.mjs";

function response(status, headers = {}, chunks = []) {
  let index = 0;
  return {
    status,
    headers: new Headers(headers),
    body: {
      getReader() {
        return {
          async read() {
            if (index >= chunks.length) return { done: true };
            return { done: false, value: Uint8Array.from(chunks[index++]) };
          },
          async cancel() {},
          releaseLock() {},
        };
      },
      async cancel() {},
    },
  };
}

test("confirms a strict one-byte range response without fetching the whole PDF", async () => {
  let request;
  const result = await probePdfHttpRangeSupport(
    "https://docs.example/manual.pdf", "docs.example",
    async (url, options) => {
      request = { url: url.toString(), options };
      return response(206, {
        "content-range": "bytes 0-0/1234567",
        "content-length": "1",
        "content-type": "application/pdf",
        etag: '"abc"',
      }, [[0x25]]);
    },
  );
  assert.equal(request.options.headers.range, "bytes=0-0");
  assert.equal(result.supported, true);
  assert.equal(result.totalBytes, 1234567);
  assert.equal(result.etag, '"abc"');
});

test("treats a server that ignores Range as unsupported and cancels the body", async () => {
  let cancelled = false;
  const result = await probePdfHttpRangeSupport(
    "https://docs.example/manual.pdf", "docs.example",
    async () => ({
      status: 200, headers: new Headers(),
      body: { async cancel() { cancelled = true; } },
    }),
  );
  assert.equal(result.supported, false);
  assert.equal(result.reason, "range_ignored");
  assert.equal(cancelled, true);
});

test("rejects cross-host redirects before following them", async () => {
  await assert.rejects(
    probePdfHttpRangeSupport(
      "https://docs.example/manual.pdf", "docs.example",
      async () => response(302, { location: "https://evil.example/manual.pdf" }),
    ),
    error => error.code === "PDF_RANGE_UNSAFE_URL",
  );
});

test("rejects malformed Content-Range and non-PDF byte zero", async () => {
  await assert.rejects(
    probePdfHttpRangeSupport("https://docs.example/a.pdf", "docs.example",
      async () => response(206, { "content-range": "bytes 0-0/*", "content-length": "1" }, [[0x25]])),
    error => error.code === "PDF_RANGE_CONTENT_RANGE_INVALID",
  );
  await assert.rejects(
    probePdfHttpRangeSupport("https://docs.example/a.pdf", "docs.example",
      async () => response(206, { "content-range": "bytes 0-0/99", "content-length": "1" }, [[0x41]])),
    error => error.code === "PDF_RANGE_PROBE_BODY_INVALID",
  );
});
