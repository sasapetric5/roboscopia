import { resolvePdfIntakeHandoff } from "../adapters/pdf-intake-handoff.mjs";
import { hashPdfByCompleteRangeSweep } from "./pdf-complete-range-sweep.mjs";
import { PDFJS_LIMITS } from "./pdfjs-text-extractor.mjs";
import { PDFJS_RANGE_LIMITS, extractPdfTextFromRanges } from "./pdfjs-range-extractor.mjs";
import { evaluateRightsDecision } from "../scripts/rights-decision-engine.mjs";

const MAX_INTEGRITY_BYTES = 32 * 1024 * 1024;
const fail = code => Object.assign(new Error(code), { code });
const cancel = async response => { try { await response?.body?.cancel?.(); } catch {} };

async function probe(url, host, fetchImpl) {
  let parsed;
  try { parsed = new URL(url); } catch { throw fail("PDF_RANGE_PROBE_URL_INVALID"); }
  if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== String(host).toLowerCase() ||
      parsed.username || parsed.password || parsed.port) throw fail("PDF_RANGE_PROBE_HOST_INVALID");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchImpl(url, {
      method: "GET", redirect: "manual", signal: controller.signal,
      headers: {
        accept: "application/pdf, application/octet-stream",
        range: "bytes=0-4", "accept-encoding": "identity",
        "user-agent": "ROBOSCOPIA-ResearchBot/1.0",
      },
    });
    if (response.status !== 206) {
      await cancel(response);
      throw fail(response.status >= 300 && response.status < 400
        ? "PDF_UNSAFE_REDIRECT" : "PDF_RANGE_PROBE_STATUS_INVALID");
    }
    if (response.url && response.url !== url) {
      await cancel(response);
      throw fail("PDF_RANGE_PROBE_FINAL_URL_CHANGED");
    }
    const match = /^bytes 0-4\/(\d+)$/i.exec(response.headers.get("content-range") || "");
    const type = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const encoding = (response.headers.get("content-encoding") || "identity").toLowerCase();
    const etag = response.headers.get("etag");
    const modified = response.headers.get("last-modified");
    const strongEtag = typeof etag === "string" && etag.length > 0 && !/^W\//i.test(etag);
    const validModified = typeof modified === "string" && Number.isFinite(Date.parse(modified));
    const length = response.headers.get("content-length");
    if (!match || (length !== null && Number(length) !== 5) ||
        !["application/pdf", "application/octet-stream"].includes(type) ||
        !["", "identity"].includes(encoding) || (!strongEtag && !validModified)) {
      await cancel(response);
      throw fail("PDF_RANGE_PROBE_RESPONSE_INVALID");
    }
    const totalBytes = Number(match[1]);
    if (!Number.isSafeInteger(totalBytes) || totalBytes < 8 || totalBytes > MAX_INTEGRITY_BYTES) {
      await cancel(response);
      throw fail("PDF_SIZE_OUT_OF_BOUNDS");
    }
    const reader = response.body?.getReader();
    if (!reader) throw fail("PDF_RANGE_PROBE_BODY_MISSING");
    const prefix = new Uint8Array(5);
    let received = 0;
    try {
      while (received < 5) {
        const part = await reader.read();
        if (part.done || !(part.value instanceof Uint8Array) || part.value.byteLength === 0 ||
            part.value.byteLength > 5 - received) {
          throw fail("PDF_RANGE_PROBE_BODY_INVALID");
        }
        prefix.set(part.value, received);
        received += part.value.byteLength;
      }
      const tail = await reader.read();
      if (!tail.done) {
        await reader.cancel();
        throw fail("PDF_RANGE_PROBE_BODY_OVERFLOW");
      }
    } finally { reader.releaseLock?.(); }
    if (prefix[0] !== 0x25 || prefix[1] !== 0x50 ||
        prefix[2] !== 0x44 || prefix[3] !== 0x46 || prefix[4] !== 0x2d) {
      throw fail("PDF_SIGNATURE_INVALID");
    }
    return {
      totalBytes,
      validatorType: strongEtag ? "etag" : "last-modified",
      validator: strongEtag ? etag : modified,
      etag: strongEtag ? etag : undefined,
      lastModified: strongEtag ? undefined : modified,
    };
  } catch (error) {
    if (error?.name === "AbortError") throw fail("PDF_RANGE_PROBE_TIMEOUT");
    throw error;
  } finally { clearTimeout(timer); }
}

function manifestMatches(manifest, identity) {
  return manifest && manifest.schemaVersion === 1 &&
    manifest.jobId === identity.jobId && manifest.sourceId === identity.sourceId &&
    manifest.documentId === identity.documentId && manifest.sourceUrl === identity.sourceUrl &&
    manifest.sourceHost === identity.sourceHost && manifest.totalBytes === identity.totalBytes &&
    manifest.validatorType === identity.validatorType && manifest.validator === identity.validator &&
    manifest.coverageStart === 0 && manifest.coverageEnd === identity.totalBytes - 1 &&
    manifest.coveredBytes === identity.totalBytes && manifest.coverageComplete === true &&
    manifest.status === "complete" && /^[a-f0-9]{64}$/.test(manifest.sha256 || "");
}

/**
 * Connects the authorized canonical handoff to the full-document Range hash
 * and immutable per-job manifest before the existing bounded PDF.js intake.
 * Files above PDF.js's current 4 MiB memory limit are integrity-checked then held.
 */
export async function executeWithPdfRangeIntegrity({
  candidate, context, sourceRegistry, documentRegistry, fetchImpl = fetch,
  getIntegrityManifest, persistIntegrityManifest, executeBoundedIntake,
  onCapabilityProbed, rangeParser = extractPdfTextFromRanges, now = () => new Date().toISOString(),
} = {}) {
  const handoff = resolvePdfIntakeHandoff({ candidate, sourceRegistry, documentRegistry });
  if (handoff.status !== "ready_for_authorized_node_intake") {
    return { status: "held", handoff, persisted: false };
  }
  if (typeof getIntegrityManifest !== "function" ||
      typeof persistIntegrityManifest !== "function" ||
      typeof executeBoundedIntake !== "function" ||
      typeof context?.jobId !== "string" ||
      !Number.isSafeInteger(context?.claimVersion) || context.claimVersion < 1) {
    throw fail("PDF_INTEGRITY_MANIFEST_PERSISTENCE_REQUIRED");
  }

  const source = sourceRegistry.sources.find(item => item.id === handoff.sourceId);
  const document = documentRegistry.sources.find(item => item.id === handoff.documentId);
  const deliveryHost = handoff.deliveryHost.toLowerCase();
  const capability = await probe(handoff.downloadUrl, deliveryHost, fetchImpl);
  const identity = {
    jobId: context.jobId, sourceId: source.id, documentId: document.id,
    sourceUrl: handoff.downloadUrl, sourceHost: deliveryHost,
    totalBytes: capability.totalBytes, validatorType: capability.validatorType,
    validator: capability.validator,
  };

  let manifest = await getIntegrityManifest();
  if (manifest !== null && manifest !== undefined) {
    if (!manifestMatches(manifest, identity)) {
      return {
        status: "held",
        handoff: { ...handoff, reasonCodes: ["PDF_INTEGRITY_MANIFEST_CONFLICT"] },
        persisted: false,
      };
    }
  } else {
    const sweep = await hashPdfByCompleteRangeSweep({
      url: handoff.downloadUrl, expectedHost: deliveryHost,
      totalBytes: capability.totalBytes, etag: capability.etag,
      lastModified: capability.lastModified, maxBytes: MAX_INTEGRITY_BYTES, fetchImpl,
    });
    manifest = {
      schemaVersion: 1, jobId: context.jobId, claimVersion: context.claimVersion,
      sourceId: source.id, documentId: document.id,
      sourceUrl: handoff.downloadUrl, sourceHost: deliveryHost,
      totalBytes: sweep.byteLength, validatorType: capability.validatorType,
      validator: sweep.validator, sha256: sweep.sha256, rangeCount: sweep.rangeCount,
      coverageStart: 0, coverageEnd: sweep.byteLength - 1,
      coveredBytes: sweep.byteLength, coverageComplete: sweep.coverageComplete,
      status: "complete", verifiedAt: Date.now(),
    };
    if (await persistIntegrityManifest(manifest) !== true) {
      throw fail("PDF_INTEGRITY_MANIFEST_PERSISTENCE_FAILED");
    }
  }

  if (manifest.sha256 !== handoff.documentSha256) {
    return {
      status: "held",
      handoff: { ...handoff, reasonCodes: ["PDF_SHA256_MISMATCH"] },
      persisted: false,
      integrity: {
        sha256: manifest.sha256, byteLength: manifest.totalBytes,
        rangeCount: manifest.rangeCount, manifestPersisted: true,
      },
    };
  }
  onCapabilityProbed?.({
    url: handoff.downloadUrl,
    validatorType: capability.validatorType,
    validator: capability.validator,
  });
  if (manifest.totalBytes > PDFJS_LIMITS.maxPdfBytes) {
    const processDecision = evaluateRightsDecision({
      source,
      document: {
        id: document.id, sourceId: source.id, assetId: document.assetId,
        sha256: manifest.sha256, rightsEvidence: document.rightsEvidence,
      },
      operation: "PROCESS", context: {}, now: now(),
    });
    if (processDecision.status !== "APPROVED") {
      return {
        status: "held",
        handoff: { ...handoff, reasonCodes: processDecision.reasonCodes },
        persisted: false, processDecision,
      };
    }
    let parsed;
    try {
      parsed = await rangeParser({
        url: handoff.downloadUrl, expectedHost: deliveryHost,
        totalBytes: manifest.totalBytes,
        etag: capability.etag, lastModified: capability.lastModified,
        fetchImpl, maxPages: PDFJS_LIMITS.maxPages,
        maxTextChars: PDFJS_RANGE_LIMITS.maxTextChars,
      });
    } catch (error) {
      if (["PDF_PAGE_COUNT_OUT_OF_BOUNDS", "PDF_EXTRACTED_TEXT_TOO_LARGE"].includes(error?.code)) {
        return {
          status: "held",
          handoff: { ...handoff, reasonCodes: [error.code] },
          persisted: false,
          integrity: { sha256: manifest.sha256, byteLength: manifest.totalBytes,
            rangeCount: manifest.rangeCount, manifestPersisted: true },
        };
      }
      throw error;
    }
    if (!Array.isArray(parsed?.pages) || parsed.pageCount !== parsed.pages.length ||
        parsed.pages.length < 1 || parsed.pages.length > PDFJS_LIMITS.maxPages ||
        parsed.pages.some((page, index) => page?.pageNumber !== index + 1 || typeof page.text !== "string")) {
      return {
        status: "held",
        handoff: { ...handoff, reasonCodes: ["PDF_RANGE_EXTRACTION_RESULT_INVALID"] },
        persisted: false,
      };
    }
    return executeBoundedIntake(candidate, {
      ...context,
      verifiedRange: { manifest, parsed, sha256: manifest.sha256 },
    });
  }

  // Files within the existing 4 MiB parser cap retain the original bounded
  // acquisition path and its independent SHA-256 verification.
  return executeBoundedIntake(candidate, context);
}
