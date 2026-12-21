import { createBoundedPdfHttpRangeTransport } from "./pdf-http-range-transport.mjs";

export const PDFJS_RANGE_LIMITS = Object.freeze({
  rangeChunkSize: 65_536,
  maxRequests: 512,
  maxTotalBytes: 32 * 1024 * 1024,
  maxConcurrentRequests: 4,
  timeoutMs: 8_000,
  maxPages: 120,
  maxTextChars: 1_000_000,
});

const fail = code => Object.assign(new Error(code), { code });

/**
 * Exercise PDF.js using a caller-authorized, pre-probed HTTP Range representation.
 * This is an extraction adapter only: caller still owns rights, full-document
 * SHA-256 verification, durable cursor/manifest, and publication gates.
 */
export async function extractPdfTextFromRanges(options, {
  getDocumentImpl,
  PDFDataRangeTransportImpl,
} = {}) {
  const parserModule = typeof getDocumentImpl === "function" && PDFDataRangeTransportImpl
    ? null
    : await import("pdfjs-serverless");
  const getDocument = getDocumentImpl ?? parserModule?.getDocument;
  const RangeTransport = PDFDataRangeTransportImpl ?? parserModule?.PDFDataRangeTransport;
  if (typeof getDocument !== "function" || typeof RangeTransport !== "function") {
    throw fail("PDF_RANGE_PARSER_API_UNAVAILABLE");
  }

  const {
    url, expectedHost, totalBytes, etag, lastModified, fetchImpl = fetch,
    rangeChunkSize = PDFJS_RANGE_LIMITS.rangeChunkSize,
    maxRequests = PDFJS_RANGE_LIMITS.maxRequests,
    maxTotalBytes = PDFJS_RANGE_LIMITS.maxTotalBytes,
    maxConcurrentRequests = PDFJS_RANGE_LIMITS.maxConcurrentRequests,
    timeoutMs = PDFJS_RANGE_LIMITS.timeoutMs,
    maxPages = PDFJS_RANGE_LIMITS.maxPages,
    maxTextChars = PDFJS_RANGE_LIMITS.maxTextChars,
  } = options ?? {};
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 120 ||
      !Number.isInteger(maxTextChars) || maxTextChars < 1 ||
      maxTextChars > PDFJS_RANGE_LIMITS.maxTextChars) {
    throw fail("PDF_RANGE_EXTRACTION_LIMITS_INVALID");
  }

  const rangeTransport = createBoundedPdfHttpRangeTransport({
    PDFDataRangeTransport: RangeTransport,
    url, expectedHost, totalBytes, etag, lastModified, fetchImpl,
    rangeChunkSize, maxRequests, maxTotalBytes, maxConcurrentRequests, timeoutMs,
  });

  let loadingTask;
  let document;
  try {
    loadingTask = getDocument({
      range: rangeTransport,
      rangeChunkSize,
      disableStream: true,
      disableAutoFetch: true,
      useSystemFonts: true,
      isEvalSupported: false,
      disableFontFace: true,
    });
    if (!loadingTask || !loadingTask.promise || typeof loadingTask.destroy !== "function") {
      throw fail("PDF_RANGE_LOADING_TASK_INVALID");
    }
    rangeTransport.setFailureHandler(() => {
      Promise.resolve(loadingTask.destroy()).catch(() => {});
    });
    if (typeof rangeTransport.transportReady !== "function") {
      throw fail("PDF_RANGE_TRANSPORT_READY_API_UNAVAILABLE");
    }
    // PDF.js waits for the custom range source to announce that its
    // representation metadata and listeners are ready before requesting data.
    rangeTransport.transportReady();

    document = await loadingTask.promise;
    if (!Number.isSafeInteger(document?.numPages) ||
        document.numPages < 1 || document.numPages > maxPages) {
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
        if (totalChars > maxTextChars) throw fail("PDF_EXTRACTED_TEXT_TOO_LARGE");
        pages.push({ pageNumber, text });
      } finally {
        page.cleanup?.();
      }
    }
    await rangeTransport.whenIdle();
    return Object.freeze({
      parser: "pdfjs-serverless",
      transport: "bounded-http-range",
      pageCount: document.numPages,
      pages,
      text: pages.map(page => "[PAGE " + page.pageNumber + "]\n" + page.text).join("\n\n"),
      range: Object.freeze({
        requestCount: rangeTransport.requestCount,
        receivedBytes: rangeTransport.receivedBytes,
        totalBytes,
      }),
      policy: Object.freeze({
        ocr: false,
        wholeDocumentSha256Verified: false,
        factualVerification: false,
        catalogMutation: false,
        publication: false,
      }),
    });
  } catch (error) {
    if (rangeTransport.failure) throw rangeTransport.failure;
    if (typeof error?.code === "string" && error.code.startsWith("PDF_")) throw error;
    throw fail("PDF_RANGE_TEXT_EXTRACTION_FAILED");
  } finally {
    await document?.destroy?.();
  }
}
