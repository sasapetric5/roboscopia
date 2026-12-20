import { extractPdfTextFromBytes } from "../worker/pdfjs-text-extractor.mjs";

const MAX_PDF_BYTES = 4 * 1024 * 1024;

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
    if (url.pathname !== "/extract" || request.method !== "POST") {
      return Response.json({ ok: false, code: "NOT_FOUND" }, { status: 404 });
    }
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > MAX_PDF_BYTES) {
      return Response.json({ ok: false, code: "PDF_TOO_LARGE" }, { status: 413 });
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    try {
      const result = await extractPdfTextFromBytes(bytes);
      return Response.json({ ok: true, ...result });
    } catch (error) {
      const code = typeof error?.code === "string" ? error.code : "PDF_TEXT_EXTRACTION_FAILED";
      const status = code === "PDF_SIZE_OUT_OF_BOUNDS" || code === "PDF_EXTRACTED_TEXT_TOO_LARGE" ? 413 : 422;
      return Response.json({ ok: false, code }, { status });
    }
  },
};
