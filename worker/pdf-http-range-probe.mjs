// Bounded HTTP Range capability probe for registered PDF delivery hosts.
// This is a transport capability check only; it does not download or persist a PDF.
const fail = code => Object.assign(new Error(code), { code });
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const RANGE = /^bytes 0-0\/(\d+)$/i;

function validateUrl(value, expectedHost) {
  let url;
  try { url = new URL(value); } catch { throw fail("PDF_RANGE_URL_INVALID"); }
  if (url.protocol !== "https:" || url.hostname !== expectedHost ||
      url.username || url.password || url.port) throw fail("PDF_RANGE_UNSAFE_URL");
  return url;
}

async function cancelBody(response) {
  try { await response.body?.cancel(); } catch { /* best-effort cancellation */ }
}

/**
 * Probe only byte 0. A server is considered range-capable only when it returns
 * 206, an exact Content-Range for byte 0, a one-byte body and a stable total.
 * A 200 response is cancelled immediately and is NOT treated as range support.
 */
export async function probePdfHttpRangeSupport(url, expectedHost, fetchImpl = fetch, {
  timeoutMs = 8_000,
  maxRedirects = 3,
} = {}) {
  if (typeof fetchImpl !== "function" || !Number.isInteger(timeoutMs) ||
      timeoutMs < 1 || !Number.isInteger(maxRedirects) || maxRedirects < 0 ||
      maxRedirects > 3) throw fail("PDF_RANGE_PROBE_CONFIG_INVALID");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let current = validateUrl(url, expectedHost);
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const response = await fetchImpl(current, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          accept: "application/pdf, application/octet-stream",
          range: "bytes=0-0",
          "user-agent": "ROBOSCOPIA-ResearchBot/1.0",
        },
      });
      if (REDIRECTS.has(response.status)) {
        const location = response.headers.get("location");
        await cancelBody(response);
        if (!location || hop === maxRedirects) throw fail("PDF_RANGE_REDIRECT_LIMIT");
        current = validateUrl(new URL(location, current).toString(), expectedHost);
        continue;
      }
      if (response.status !== 206) {
        await cancelBody(response);
        return Object.freeze({
          supported: false,
          reason: response.status === 200 ? "range_ignored" :
            response.status === 416 ? "range_rejected" : "unexpected_status",
          status: response.status,
          finalUrl: current.toString(),
          totalBytes: null,
          etag: null,
          lastModified: null,
        });
      }

      const match = RANGE.exec(response.headers.get("content-range") || "");
      const totalBytes = match ? Number(match[1]) : NaN;
      const rawContentLength = response.headers.get("content-length");
      const contentLength = rawContentLength === null ? null : Number(rawContentLength);
      const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!match || !Number.isSafeInteger(totalBytes) || totalBytes < 8 ||
          (contentLength !== null && contentLength !== 1) ||
          (contentType && !["application/pdf", "application/octet-stream"].includes(contentType))) {
        await cancelBody(response);
        throw fail("PDF_RANGE_CONTENT_RANGE_INVALID");
      }
      const reader = response.body?.getReader();
      if (!reader) throw fail("PDF_RANGE_BODY_MISSING");
      let first;
      let extra = false;
      try {
        const part = await reader.read();
        if (!part.done && part.value?.byteLength === 1) first = part.value[0];
        const tail = await reader.read();
        extra = !tail.done;
        if (extra) await reader.cancel();
      } finally { reader.releaseLock?.(); }
      if (first !== 0x25 || extra) throw fail("PDF_RANGE_PROBE_BODY_INVALID");
      return Object.freeze({
        supported: true,
        reason: "single_byte_range_confirmed",
        status: 206,
        finalUrl: current.toString(),
        totalBytes,
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
      });
    }
    throw fail("PDF_RANGE_REDIRECT_LIMIT");
  } catch (error) {
    if (error?.name === "AbortError") throw fail("PDF_RANGE_PROBE_TIMEOUT");
    throw error;
  } finally { clearTimeout(timer); }
}
