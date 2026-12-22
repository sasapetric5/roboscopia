import { extractPdfTextFromBytes } from "../worker/pdfjs-text-extractor.mjs";
import { extractPdfTextFromRanges } from "../worker/pdfjs-range-extractor.mjs";

const MAX_PDF_BYTES = 4 * 1024 * 1024;
const MAX_RANGE_FIXTURE_BYTES = 32 * 1024 * 1024;
const ETAG = '"roboscopia-synthetic-range-fixture-v1"';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      return Response.json({
        ok: true,
        runtime: "cloudflare-workerd",
        parser: "pdfjs-serverless",
        execution: "text-layer-only",
      });
    }
    if (!["/extract", "/extract-range"].includes(url.pathname) || request.method !== "POST") {
      return Response.json({ ok: false, code: "NOT_FOUND" }, { status: 404 });
    }

    const isRange = url.pathname === "/extract-range";
    const limit = isRange ? MAX_RANGE_FIXTURE_BYTES : MAX_PDF_BYTES;
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > limit) {
      return Response.json({ ok: false, code: "PDF_TOO_LARGE" }, { status: 413 });
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > limit) {
      return Response.json({ ok: false, code: "PDF_TOO_LARGE" }, { status: 413 });
    }
    try {
      const result = isRange
        ? await extractPdfTextFromRanges({
            url: "https://fixture.example/roboscopia-synthetic-range.pdf",
            expectedHost: "fixture.example",
            totalBytes: bytes.byteLength,
            etag: ETAG,
            rangeChunkSize: 65_536,
            maxTotalBytes: MAX_RANGE_FIXTURE_BYTES,
            fetchImpl: async (_url, options) => {
              globalThis.__roboscopiaRangeProbeCount = (globalThis.__roboscopiaRangeProbeCount || 0) + 1;
              if (globalThis.__roboscopiaRangeProbeCount <= 16) {
                console.log("[pdf-range-probe] request", globalThis.__roboscopiaRangeProbeCount, options.headers.range);
              }
              const match = /^bytes=(\d+)-(\d+)$/.exec(options.headers.range || "");
              if (!match || options.headers["if-range"] !== ETAG) {
                return new Response(null, { status: 416 });
              }
              const begin = Number(match[1]);
              const end = Number(match[2]) + 1;
              if (begin < 0 || end > bytes.byteLength || end <= begin) {
                return new Response(null, { status: 416 });
              }
              console.log("[pdf-range-probe] response", begin, end, end - begin);
              return new Response(bytes.slice(begin, end), {
                status: 206,
                headers: {
                  "content-range": "bytes " + begin + "-" + (end - 1) + "/" + bytes.byteLength,
                  "content-length": String(end - begin),
                  "content-type": "application/pdf",
                  etag: ETAG,
                },
              });
            },
          })
        : await extractPdfTextFromBytes(bytes);
      return Response.json({ ok: true, ...result });
    } catch (error) {
      const code = typeof error?.code === "string"
        ? error.code
        : isRange ? "PDF_RANGE_TEXT_EXTRACTION_FAILED" : "PDF_TEXT_EXTRACTION_FAILED";
      const status = code.includes("SIZE") || code.includes("TOO_LARGE") ? 413 : 422;
      return Response.json({ ok: false, code }, { status });
    }
  },
};
