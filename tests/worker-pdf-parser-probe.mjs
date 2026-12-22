import { extractPdfTextFromBytes } from "../worker/pdfjs-text-extractor.mjs";
import { extractPdfTextFromRanges } from "../worker/pdfjs-range-extractor.mjs";
import { executeWithPdfRangeIntegrity } from "../worker/pdf-range-intake-integration.mjs";
import { createWorkerAuthorizedPdfIntakeExecutor } from "../worker/authorized-pdf-intake-executor.mjs";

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
    if (!["/extract", "/extract-range", "/intake-range"].includes(url.pathname) || request.method !== "POST") {
      return Response.json({ ok: false, code: "NOT_FOUND" }, { status: 404 });
    }

    const isRange = url.pathname === "/extract-range";
    const isAuthorizedRange = url.pathname === "/intake-range";
    const limit = (isRange || isAuthorizedRange) ? MAX_RANGE_FIXTURE_BYTES : MAX_PDF_BYTES;
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > limit) {
      return Response.json({ ok: false, code: "PDF_TOO_LARGE" }, { status: 413 });
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > limit) {
      return Response.json({ ok: false, code: "PDF_TOO_LARGE" }, { status: 413 });
    }
    try {
      if (isAuthorizedRange) {
        const digestBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const documentSha256 = [...digestBytes].map(value => value.toString(16).padStart(2, "0")).join("");
        const downloadUrl = "https://fixture.example/roboscopia-synthetic-authorized-range.pdf";
        const sourceUrl = "https://fixture.example/roboscopia-synthetic-authorized-range-source";
        const source = {
          id: "src-9876", canonicalUrl: sourceUrl, reviewStatus: "verified",
          authorityTier: "manufacturer_primary",
          rights: { processingPermitted: true, automatedAccessPermitted: true,
            reviewedBy: "ROBOSCOPIA Workerd test", reviewedAt: "2026-12-01T00:00:00.000Z",
            basis: "Original synthetic fixture; test-only permission.", redistributionPermitted: "unknown" },
        };
        const document = {
          id: "synthetic-authorized-range", canonicalSourceId: source.id, documentType: "pdf",
          modelIds: ["synthetic-model"], title: "Synthetic authorized range fixture",
          sourcePageUrl: sourceUrl, downloadUrl, officialHost: "fixture.example",
          deliveryHost: "fixture.example",
          rightsEvidence: {
            documentId: "synthetic-authorized-range", documentUrl: downloadUrl,
            documentSha256, url: sourceUrl, sha256: "b".repeat(64),
            locator: "Original synthetic test fixture", evidenceKind: "test_fixture",
            licenseId: "CC-BY-4.0", permissions: { download: true, process: true },
          },
        };
        const sourceRegistry = {
          sources: [source],
          records: [{ id: "synthetic-model", model: "Synthetic Range Model", manufacturerId: "synthetic-maker" }],
        };
        const documentRegistry = { sources: [document] };
        let manifest = null;
        let persistedReport = null;
        const persistedBatches = [];
        let rangeDetails = null;
        const fetchImpl = async (_sourceUrl, options = {}) => {
          const match = /^bytes=(\d+)-(\d+)$/.exec(options.headers?.range || "");
          if (!match || (options.headers?.["if-range"] && options.headers["if-range"] !== ETAG)) {
            return new Response(null, { status: 416 });
          }
          const begin = Number(match[1]);
          const end = Number(match[2]) + 1;
          if (begin < 0 || end > bytes.byteLength || end <= begin) {
            return new Response(null, { status: 416 });
          }
          return new Response(bytes.slice(begin, end), {
            status: 206,
            headers: {
              "content-range": "bytes " + begin + "-" + (end - 1) + "/" + bytes.byteLength,
              "content-length": String(end - begin),
              "content-type": "application/pdf", etag: ETAG,
            },
          });
        };
        const executor = createWorkerAuthorizedPdfIntakeExecutor({
          sourceRegistry, documentRegistry, fetchImpl,
          persistReport: async report => { persistedReport = report; return true; },
          persistIntelligenceBatch: async batch => { persistedBatches.push(batch); return true; },
          now: () => "2026-12-22T00:00:00.000Z",
        });
        const result = await executeWithPdfRangeIntegrity({
          candidate: { url: downloadUrl, sourceId: source.id, robotsAllowed: true },
          context: { jobId: "123e4567-e89b-12d3-a456-426614174099", claimVersion: 1 },
          sourceRegistry, documentRegistry, fetchImpl,
          getIntegrityManifest: async () => manifest,
          persistIntegrityManifest: async value => { manifest = value; return true; },
          now: () => "2026-12-22T00:00:00.000Z",
          executeBoundedIntake: async (candidate, context) => {
            rangeDetails = context.verifiedRange.parsed;
            return executor(candidate, context);
          },
        });
        return Response.json({
          ok: result.status === "bound_for_review" && result.persisted === true &&
            persistedReport !== null && persistedBatches.length > 0,
          status: result.status, persisted: result.persisted,
          report: persistedReport ? {
            ...persistedReport, parser: rangeDetails?.parser, transport: rangeDetails?.transport,
          } : null,
          batchCount: persistedBatches.length,
          manifest: {
            sha256: manifest?.sha256, byteLength: manifest?.totalBytes,
            rangeCount: manifest?.rangeCount, coverageComplete: manifest?.coverageComplete,
          },
          policy: { factualVerification: false, catalogMutation: false, publication: false },
        });
      }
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
              if (!match || (options.headers["if-range"] && options.headers["if-range"] !== ETAG)) {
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
