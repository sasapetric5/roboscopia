// Bounded HTTP range transport for the PDFDataRangeTransport API in PDF.js.
// The caller must first perform the one-byte capability probe and bind this
// transport to that probe's exact URL, byte length and strong validator.
const fail = code => Object.assign(new Error(code), { code });
const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/i;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

function cancel(response) {
  return Promise.resolve(response?.body?.cancel?.()).catch(() => {});
}

function validateConfig(options) {
  const {
    PDFDataRangeTransport, url, expectedHost, totalBytes, etag, lastModified,
    rangeChunkSize = 65_536, maxRequests = 256, maxTotalBytes = 32 * 1024 * 1024,
    maxConcurrentRequests = 4, timeoutMs = 8_000, fetchImpl = fetch,
  } = options || {};
  let parsed;
  try { parsed = new URL(url); } catch { throw fail("PDF_RANGE_TRANSPORT_URL_INVALID"); }
  if (typeof PDFDataRangeTransport !== "function" ||
      parsed.protocol !== "https:" || parsed.hostname !== expectedHost ||
      parsed.username || parsed.password || parsed.port ||
      !Number.isSafeInteger(totalBytes) || totalBytes < 8 ||
      !Number.isInteger(rangeChunkSize) || rangeChunkSize < 1 ||
      !Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > 4096 ||
      !Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < 1 ||
      maxTotalBytes > 64 * 1024 * 1024 ||
      !Number.isInteger(maxConcurrentRequests) || maxConcurrentRequests < 1 ||
      maxConcurrentRequests > 8 ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000 ||
      typeof fetchImpl !== "function") {
    throw fail("PDF_RANGE_TRANSPORT_CONFIG_INVALID");
  }
  const strongEtag = typeof etag === "string" && etag.length > 0 && !/^W\//i.test(etag)
    ? etag : null;
  const modified = typeof lastModified === "string" && lastModified.length > 0
    ? lastModified : null;
  if (!strongEtag && !modified) throw fail("PDF_RANGE_VALIDATOR_REQUIRED");
  return {
    PDFDataRangeTransport, url: parsed.toString(), expectedHost, totalBytes,
    validator: strongEtag ? { header: "if-range", value: strongEtag, responseHeader: "etag" }
      : { header: "if-range", value: modified, responseHeader: "last-modified" },
    rangeChunkSize, maxRequests, maxTotalBytes: Math.min(maxTotalBytes, totalBytes),
    maxConcurrentRequests, timeoutMs, fetchImpl,
  };
}

/**
 * Creates a PDF.js range transport bound to one probed representation.
 *
 * PDF.js calls requestDataRange(begin, end), where end is exclusive. Each
 * request is independently bounded and must return an exact 206 response.
 * Errors are surfaced through onFailure; the owner should destroy the loading
 * task so PDF.js cannot wait forever for a range that will never arrive.
 */
export function createBoundedPdfHttpRangeTransport(options) {
  const config = validateConfig(options);

  class BoundedPdfHttpRangeTransport extends config.PDFDataRangeTransport {
    constructor() {
      super(config.totalBytes, new Uint8Array(0), false);
      this.failure = null;
      this.requestCount = 0;
      this.receivedBytes = 0;
      this.activeRequests = 0;
      this.queue = [];
      this.inflight = new Map();
      this.completed = new Set();
      this.intervals = [];
      this.failureHandler = null;
      this.idleWaiters = [];
      this.controllers = new Set();
    }

    abort() {
      this.#recordFailure(fail("PDF_RANGE_TRANSPORT_ABORTED"));
    }

    setFailureHandler(handler) {
      if (handler !== null && typeof handler !== "function") {
        throw fail("PDF_RANGE_FAILURE_HANDLER_INVALID");
      }
      this.failureHandler = handler;
    }

    requestDataRange(begin, end) {
      if (this.failure) return Promise.reject(this.failure);
      if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) ||
          begin < 0 || end <= begin || end > config.totalBytes ||
          begin % config.rangeChunkSize !== 0 ||
          end - begin > config.rangeChunkSize ||
          end !== Math.min(begin + config.rangeChunkSize, config.totalBytes)) {
        return Promise.reject(this.#recordFailure(fail("PDF_RANGE_REQUEST_BOUNDS_INVALID")));
      }
      const key = begin + ":" + end;
      if (this.completed.has(key)) return Promise.resolve({ duplicate: true });
      if (this.inflight.has(key)) return this.inflight.get(key);
      if (this.requestCount >= config.maxRequests) {
        return Promise.reject(this.#recordFailure(fail("PDF_RANGE_REQUEST_LIMIT_EXCEEDED")));
      }
      if (this.receivedBytes + this.queue.reduce((sum, item) => sum + item.bytes, 0) +
          this.#activeReservedBytes() + (end - begin) > config.maxTotalBytes) {
        return Promise.reject(this.#recordFailure(fail("PDF_RANGE_BYTE_BUDGET_EXCEEDED")));
      }
      if (this.intervals.some(range => begin < range.end && end > range.begin)) {
        return Promise.reject(this.#recordFailure(fail("PDF_RANGE_OVERLAP_REJECTED")));
      }

      this.requestCount += 1;
      this.intervals.push({ begin, end });
      const promise = new Promise((resolve, reject) => {
        this.queue.push({ begin, end, key, bytes: end - begin, resolve, reject });
        this.#pump();
      });
      this.inflight.set(key, promise);
      promise.catch(error => { this.#recordFailure(error); });
      return promise;
    }

    #activeReservedBytes() {
      return this.activeBytes || 0;
    }

    #recordFailure(error) {
      if (!this.failure) {
        this.failure = error?.code ? error : fail("PDF_RANGE_TRANSPORT_FAILED");
        for (const controller of this.controllers) controller.abort();
        for (const item of this.queue.splice(0)) {
          this.inflight.delete(item.key);
          item.reject(this.failure);
        }
        try { this.failureHandler?.(this.failure); } catch { /* owner callback is best effort */ }
        this.#notifyIdle();
      }
      return this.failure;
    }

    #pump() {
      while (!this.failure && this.activeRequests < config.maxConcurrentRequests &&
             this.queue.length > 0) {
        const item = this.queue.shift();
        this.activeRequests += 1;
        this.activeBytes = (this.activeBytes || 0) + item.bytes;
        this.#fetchRange(item).then(data => {
          if (this.failure) throw this.failure;
          this.receivedBytes += data.byteLength;
          this.completed.add(item.key);
          console.log("[pdf-range-transport] deliver", item.begin, data.byteLength);
          this.onDataRange(item.begin, data);
          item.resolve({ duplicate: false, bytes: data.byteLength });
        }).catch(error => {
          item.reject(this.#recordFailure(error));
        }).finally(() => {
          this.activeRequests -= 1;
          this.activeBytes -= item.bytes;
          this.inflight.delete(item.key);
          this.#pump();
          this.#notifyIdle();
        });
      }
      this.#notifyIdle();
    }

    async #fetchRange(item) {
      const controller = new AbortController();
      this.controllers.add(controller);
      const timer = setTimeout(() => controller.abort(), config.timeoutMs);
      try {
        console.log("[pdf-range-transport] fetch-start", item.begin, item.end);
        const response = await config.fetchImpl(config.url, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            accept: "application/pdf, application/octet-stream",
            range: "bytes=" + item.begin + "-" + (item.end - 1),
            [config.validator.header]: config.validator.value,
            "accept-encoding": "identity",
            "user-agent": "ROBOSCOPIA-ResearchBot/1.0",
          },
        });
        console.log("[pdf-range-transport] fetch-response", item.begin, response.status);
        if (REDIRECTS.has(response.status)) {
          await cancel(response);
          throw fail("PDF_RANGE_REDIRECT_REJECTED");
        }
        if (response.status !== 206) {
          await cancel(response);
          throw fail(response.status === 200
            ? "PDF_RANGE_REPRESENTATION_CHANGED_OR_RANGE_IGNORED"
            : "PDF_RANGE_HTTP_STATUS_INVALID");
        }
        if (response.url && response.url !== config.url) {
          await cancel(response);
          throw fail("PDF_RANGE_FINAL_URL_CHANGED");
        }
        const contentRange = CONTENT_RANGE.exec(response.headers.get("content-range") || "");
        const rawLength = response.headers.get("content-length");
        const contentLength = rawLength === null ? null : Number(rawLength);
        const contentType = (response.headers.get("content-type") || "")
          .split(";")[0].trim().toLowerCase();
        const encoding = (response.headers.get("content-encoding") || "identity").toLowerCase();
        if (!contentRange ||
            Number(contentRange[1]) !== item.begin ||
            Number(contentRange[2]) !== item.end - 1 ||
            Number(contentRange[3]) !== config.totalBytes ||
            (contentLength !== null && contentLength !== item.end - item.begin) ||
            (contentType && !["application/pdf", "application/octet-stream"].includes(contentType)) ||
            !["", "identity"].includes(encoding) ||
            response.headers.get(config.validator.responseHeader) !== config.validator.value) {
          await cancel(response);
          throw fail("PDF_RANGE_RESPONSE_VALIDATION_FAILED");
        }
        console.log("[pdf-range-transport] response-validated", item.begin);
        const reader = response.body?.getReader();
        if (!reader) throw fail("PDF_RANGE_BODY_MISSING");
        const bytes = new Uint8Array(item.end - item.begin);
        let offset = 0;
        try {
          while (offset < bytes.byteLength) {
            const part = await reader.read();
            console.log("[pdf-range-transport] body-read", item.begin, part.done, part.value?.byteLength || 0);
            if (part.done || !(part.value instanceof Uint8Array) || part.value.byteLength === 0 ||
                part.value.byteLength > bytes.byteLength - offset) {
              await reader.cancel();
              throw fail("PDF_RANGE_BODY_LENGTH_INVALID");
            }
            bytes.set(part.value, offset);
            offset += part.value.byteLength;
          }
          const tail = await reader.read();
          console.log("[pdf-range-transport] body-tail", item.begin, tail.done, tail.value?.byteLength || 0);
          if (!tail.done) {
            await reader.cancel();
            throw fail("PDF_RANGE_BODY_OVERFLOW");
          }
        } finally { reader.releaseLock?.(); }
        return bytes;
      } catch (error) {
        if (error?.name === "AbortError") throw fail("PDF_RANGE_REQUEST_TIMEOUT");
        throw error;
      } finally {
        clearTimeout(timer);
        this.controllers.delete(controller);
      }
    }

    async whenIdle() {
      if (this.activeRequests === 0 && this.queue.length === 0) {
        if (this.failure) throw this.failure;
        return;
      }
      await new Promise((resolve, reject) => this.idleWaiters.push({ resolve, reject }));
      if (this.failure) throw this.failure;
    }

    #notifyIdle() {
      if (this.activeRequests !== 0 || this.queue.length !== 0) return;
      for (const waiter of this.idleWaiters.splice(0)) {
        if (this.failure) waiter.reject(this.failure);
        else waiter.resolve();
      }
    }
  }

  return new BoundedPdfHttpRangeTransport();
}
