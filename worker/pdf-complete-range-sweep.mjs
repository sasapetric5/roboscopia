// Sequential, bounded full-representation HTTP Range sweep for PDF integrity.
// Every byte is requested exactly once in ascending order and fed directly to SHA-256.
import { IncrementalSha256 } from "./incremental-sha256.mjs";

const fail = code => Object.assign(new Error(code), { code });
const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/i;

async function cancel(response) {
  try { await response?.body?.cancel?.(); } catch { /* best effort */ }
}

function validate(options) {
  const {
    url, expectedHost, totalBytes, etag, lastModified,
    rangeChunkSize = 65_536, maxRequests = 1024,
    maxBytes = 32 * 1024 * 1024, timeoutMs = 8_000,
    maxTotalTimeMs = 25_000, fetchImpl = fetch, onProgress,
  } = options || {};
  let parsed;
  try { parsed = new URL(url); } catch { throw fail("PDF_SWEEP_URL_INVALID"); }
  const strongEtag = typeof etag === "string" && etag.length > 0 && !/^W\//i.test(etag)
    ? etag : null;
  const modified = typeof lastModified === "string" && lastModified.length > 0
    ? lastModified : null;
  if (parsed.protocol !== "https:" || parsed.hostname !== expectedHost ||
      parsed.username || parsed.password || parsed.port ||
      !Number.isSafeInteger(totalBytes) || totalBytes < 8 ||
      !Number.isSafeInteger(maxBytes) || maxBytes < totalBytes || maxBytes > 64 * 1024 * 1024 ||
      !Number.isInteger(rangeChunkSize) || rangeChunkSize < 1 || rangeChunkSize > 1024 * 1024 ||
      !Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > 4096 ||
      Math.ceil(totalBytes / rangeChunkSize) > maxRequests ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000 ||
      !Number.isInteger(maxTotalTimeMs) || maxTotalTimeMs < 1 || maxTotalTimeMs > 120_000 ||
      typeof fetchImpl !== "function" ||
      (onProgress !== undefined && typeof onProgress !== "function")) {
    throw fail("PDF_SWEEP_CONFIG_INVALID");
  }
  if (!strongEtag && !modified) throw fail("PDF_SWEEP_VALIDATOR_REQUIRED");
  return {
    url: parsed.toString(), expectedHost, totalBytes, rangeChunkSize,
    maxRequests, maxBytes, timeoutMs, maxTotalTimeMs, fetchImpl, onProgress,
    validator: strongEtag
      ? { value: strongEtag, responseHeader: "etag" }
      : { value: modified, responseHeader: "last-modified" },
  };
}

/**
 * Hashes the complete probed PDF representation using sequential exact 206 ranges.
 * No range is retried or skipped: any mismatch aborts the sweep and no digest is returned.
 * Caller must bind URL, length and validator to a successful authorized capability probe.
 */
export async function hashPdfByCompleteRangeSweep(options) {
  const config = validate(options);
  const startedAt = Date.now();
  const deadline = startedAt + config.maxTotalTimeMs;
  const hash = new IncrementalSha256();
  let offset = 0;
  let rangeCount = 0;
  const pdfSignature = new Uint8Array(5);

  while (offset < config.totalBytes) {
    const remainingTime = deadline - Date.now();
    if (remainingTime <= 0) throw fail("PDF_SWEEP_TOTAL_TIMEOUT");
    if (rangeCount >= config.maxRequests) throw fail("PDF_SWEEP_REQUEST_LIMIT_EXCEEDED");

    const endExclusive = Math.min(offset + config.rangeChunkSize, config.totalBytes);
    const expectedLength = endExclusive - offset;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(config.timeoutMs, remainingTime));
    let response;
    try {
      response = await config.fetchImpl(config.url, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          accept: "application/pdf, application/octet-stream",
          range: "bytes=" + offset + "-" + (endExclusive - 1),
          "if-range": config.validator.value,
          "accept-encoding": "identity",
          "user-agent": "ROBOSCOPIA-ResearchBot/1.0",
        },
      });
      if (response.status !== 206) {
        await cancel(response);
        throw fail(response.status === 200
          ? "PDF_SWEEP_RANGE_IGNORED_OR_REPRESENTATION_CHANGED"
          : "PDF_SWEEP_HTTP_STATUS_INVALID");
      }
      if (response.url && response.url !== config.url) {
        await cancel(response);
        throw fail("PDF_SWEEP_FINAL_URL_CHANGED");
      }
      const match = CONTENT_RANGE.exec(response.headers.get("content-range") || "");
      const rawLength = response.headers.get("content-length");
      const contentLength = rawLength === null ? null : Number(rawLength);
      const contentType = (response.headers.get("content-type") || "")
        .split(";")[0].trim().toLowerCase();
      const encoding = (response.headers.get("content-encoding") || "identity").toLowerCase();
      if (!match || Number(match[1]) !== offset ||
          Number(match[2]) !== endExclusive - 1 ||
          Number(match[3]) !== config.totalBytes ||
          (contentLength !== null && contentLength !== expectedLength) ||
          !["application/pdf", "application/octet-stream"].includes(contentType) ||
          !["", "identity"].includes(encoding) ||
          response.headers.get(config.validator.responseHeader) !== config.validator.value) {
        await cancel(response);
        throw fail("PDF_SWEEP_RANGE_RESPONSE_INVALID");
      }

      const reader = response.body?.getReader();
      if (!reader) throw fail("PDF_SWEEP_BODY_MISSING");
      let rangeBytes = 0;
      try {
        while (rangeBytes < expectedLength) {
          const part = await reader.read();
          if (part.done || !(part.value instanceof Uint8Array) || part.value.byteLength === 0 ||
              part.value.byteLength > expectedLength - rangeBytes) {
            await reader.cancel();
            throw fail("PDF_SWEEP_RANGE_BODY_LENGTH_INVALID");
          }
          const documentOffset = offset + rangeBytes;
          if (documentOffset < 5) {
            const signatureLength = Math.min(part.value.byteLength, 5 - documentOffset);
            pdfSignature.set(part.value.subarray(0, signatureLength), documentOffset);
            if (documentOffset + signatureLength === 5 &&
                (pdfSignature[0] !== 0x25 || pdfSignature[1] !== 0x50 ||
                 pdfSignature[2] !== 0x44 || pdfSignature[3] !== 0x46 || pdfSignature[4] !== 0x2d)) {
              await reader.cancel();
              throw fail("PDF_SWEEP_PDF_SIGNATURE_INVALID");
            }
          }
          hash.update(part.value);
          rangeBytes += part.value.byteLength;
        }
        const tail = await reader.read();
        if (!tail.done) {
          await reader.cancel();
          throw fail("PDF_SWEEP_RANGE_BODY_OVERFLOW");
        }
      } finally {
        reader.releaseLock?.();
      }
      if (rangeBytes !== expectedLength) throw fail("PDF_SWEEP_RANGE_BODY_LENGTH_INVALID");
      offset = endExclusive;
      rangeCount += 1;
      config.onProgress?.(Object.freeze({
        receivedBytes: offset, totalBytes: config.totalBytes, rangeCount,
      }));
    } catch (error) {
      if (error?.name === "AbortError") {
        throw fail(Date.now() >= deadline ? "PDF_SWEEP_TOTAL_TIMEOUT" : "PDF_SWEEP_RANGE_TIMEOUT");
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  if (offset !== config.totalBytes) throw fail("PDF_SWEEP_COVERAGE_INCOMPLETE");
  return Object.freeze({
    sha256: hash.digestHex(),
    byteLength: offset,
    rangeCount,
    coverageComplete: true,
    validator: config.validator.value,
  });
}
