import { getDocument } from "pdfjs-serverless";

const MAX_PDF_BYTES = 4 * 1024 * 1024;
const MAX_PAGES = 10;
const MAX_TEXT_CHARS = 1_000_000;

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      return Response.json({ ok: true, runtime: "cloudflare-workerd", parser: "pdfjs-serverless", execution: "text-layer-only" });
    }
    if (url.pathname !== "/extract" || request.method !== "POST") {
      return Response.json({ ok: false, code: "NOT_FOUND" }, { status: 404 });
    }
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > MAX_PDF_BYTES) return Response.json({ ok: false, code: "PDF_TOO_LARGE" }, { status: 413 });
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length < 8 || bytes.length > MAX_PDF_BYTES) {
      return Response.json({ ok: false, code: "PDF_SIZE_OUT_OF_BOUNDS" }, { status: 413 });
    }
    if (new TextDecoder("ascii").decode(bytes.subarray(0, 5)) !== "%PDF-") {
      return Response.json({ ok: false, code: "PDF_SIGNATURE_INVALID" }, { status: 415 });
    }

    let document;
    try {
      document = await getDocument({
        data: bytes,
        useSystemFonts: true,
        isEvalSupported: false,
        disableFontFace: true,
      }).promise;
      if (!Number.isSafeInteger(document.numPages) || document.numPages < 1 || document.numPages > MAX_PAGES) {
        return Response.json({ ok: false, code: "PDF_PAGE_COUNT_OUT_OF_BOUNDS" }, { status: 422 });
      }
      const pages = [];
      let totalChars = 0;
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        const page = await document.getPage(pageNumber);
        const content = await page.getTextContent();
        const text = content.items.map(item => item && typeof item.str === "string" ? item.str : "").filter(Boolean).join(" ");
        totalChars += text.length;
        if (totalChars > MAX_TEXT_CHARS) {
          return Response.json({ ok: false, code: "PDF_EXTRACTED_TEXT_TOO_LARGE" }, { status: 413 });
        }
        pages.push({ pageNumber, text });
        page.cleanup();
      }
      return Response.json({
        ok: true,
        parser: "pdfjs-serverless",
        pageCount: document.numPages,
        text: pages.map(page => "[PAGE " + page.pageNumber + "]\n" + page.text).join("\n\n"),
        policy: { ocr: false, factualVerification: false, catalogMutation: false, publication: false },
      });
    } catch {
      return Response.json({ ok: false, code: "PDF_TEXT_EXTRACTION_FAILED" }, { status: 422 });
    } finally {
      await document?.destroy?.();
    }
  },
};
