// Durable Object adapter for per-batch PDF provider attempt receipts.
const plain = value => value !== null && typeof value === "object" &&
  !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

export function createPdfProviderAttemptRecorder({ ledgerNamespace, now = () => Date.now() } = {}) {
  if (!ledgerNamespace || typeof ledgerNamespace.idFromName !== "function" ||
      typeof ledgerNamespace.get !== "function" || typeof now !== "function") {
    throw new TypeError("PDF_PROVIDER_ATTEMPT_ADAPTER_DEPENDENCIES_REQUIRED");
  }
  return async function recordAttempt(input) {
    if (!plain(input) || typeof input.batchId !== "string" ||
        !/^[A-Za-z0-9:._-]{1,160}$/.test(input.batchId) ||
        input.attemptId !== input.batchId + ":" + input.attemptNumber) {
      throw new TypeError("PDF_PROVIDER_ATTEMPT_INPUT_INVALID");
    }
    const recordedAt = now();
    if (!Number.isSafeInteger(recordedAt) || recordedAt < 0) {
      throw new Error("PDF_PROVIDER_ATTEMPT_CLOCK_INVALID");
    }
    const name = "pdf-provider-attempts:" + input.batchId;
    const stub = ledgerNamespace.get(ledgerNamespace.idFromName(name));
    if (!stub || typeof stub.fetch !== "function") {
      throw new Error("PDF_PROVIDER_ATTEMPT_LEDGER_UNAVAILABLE");
    }
    const payload = { ...input, recordedAt };
    const response = await stub.fetch("https://roboscopia-ledger.internal/pdf/provider-attempt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    let result;
    try { result = await response.json(); }
    catch { throw new Error("PDF_PROVIDER_ATTEMPT_LEDGER_RESPONSE_INVALID"); }
    if (!response.ok || !plain(result) || result.ok !== true) {
      throw new Error(typeof result?.code === "string"
        ? result.code : "PDF_PROVIDER_ATTEMPT_LEDGER_WRITE_FAILED");
    }
    return { duplicate: result.duplicate === true, record: result.record };
  };
}
