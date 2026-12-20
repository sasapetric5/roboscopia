
export const PDFJS_LIMITS = Object.freeze({
  maxPdfBytes: 4 * 1024 * 1024,
  maxPages: 10,
  maxTextChars: 1_000_000,
});

const fail = code => Object.assign(new Error(code), { code });

/**
 * Bounded, text-layer-only PDF extraction for the Roboscopia Cloudflare Worker.
 * Caller must perform DOWNLOAD/PROCESS rights checks and SHA-256 binding first.
 * This function never fetches, persists, verifies claims, or publishes content.
 */
export async function extractPdfTextFromBytes(input, { getDocumentImpl } = {}) {
  if (!(input instanceof Uint8Array)) throw fail("PDF_BYTES_MUST_BE_UINT8ARRAY");
  if (input.byteLength < 8 || input.byteLength > PDFJS_LIMITS.maxPdfBytes) {
    throw fail("PDF_SIZE_OUT_OF_BOUNDS");
  }
  if (new TextDecoder("ascii").decode(input.subarray(0, 5)) !== "%PDF-") {
    throw fail("PDF_SIGNATURE_INVALID");
  }
  let document;
  try {
    // Load the Worker-only dependency lazily so unrelated Node test suites can
    // import this module without installing the isolated Worker runtime package.
    const parser = typeof getDocumentImpl === "function"
      ? getDocumentImpl
      : (await import("pdfjs-serverless")).getDocument;
    if (typeof parser !== "function") throw fail("PDF_PARSER_UNAVAILABLE");
    document = await parser({
      data: input,
      useSystemFonts: true,
      isEvalSupported: false,
      disableFontFace: true,
    }).promise;
    if (!Number.isSafeInteger(document?.numPages) ||
        document.numPages < 1 || document.numPages > PDFJS_LIMITS.maxPages) {
      throw fail("PDF_PAGE_COUNT_OUT_OF_BOUNDS");
    }

    const pages = [];
    let totalChars = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const text = content.items
          .map(item => item && typeof item.str === "string" ? item.str : "")
          .filter(Boolean).join(" ");
        totalChars += text.length;
        if (totalChars > PDFJS_LIMITS.maxTextChars) {
          throw fail("PDF_EXTRACTED_TEXT_TOO_LARGE");
        }
        pages.push({ pageNumber, text });
      } finally {
        page.cleanup?.();
      }
    }

    return Object.freeze({
      parser: "pdfjs-serverless",
      pageCount: document.numPages,
      pages,
      text: pages.map(page => "[PAGE " + page.pageNumber + "]\n" + page.text).join("\n\n"),
      policy: Object.freeze({
        ocr: false,
        factualVerification: false,
        catalogMutation: false,
        publication: false,
      }),
    });
  } catch (error) {
    if (typeof error?.code === "string" && error.code.startsWith("PDF_")) throw error;
    throw fail("PDF_TEXT_EXTRACTION_FAILED");
  } finally {
    await document?.destroy?.();
  }
}
