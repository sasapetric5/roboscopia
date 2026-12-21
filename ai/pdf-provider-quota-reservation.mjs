// Durable Object adapter for atomic, one-shot PDF provider quota reservations.
// Authorization facts are supplied by the trusted runtime registry, never inferred
// from provider output or model responses.
const plain = value => value !== null && typeof value === "object" &&
  !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

export function createPdfProviderQuotaReservation({
  ledgerNamespace,
  getCredentialAuthorization,
  getDailyLimit,
  now = () => Date.now(),
} = {}) {
  if (!ledgerNamespace || typeof ledgerNamespace.idFromName !== "function" ||
      typeof ledgerNamespace.get !== "function" ||
      typeof getCredentialAuthorization !== "function" ||
      typeof getDailyLimit !== "function" || typeof now !== "function") {
    throw new TypeError("PDF_PROVIDER_QUOTA_ADAPTER_DEPENDENCIES_REQUIRED");
  }

  return async function reserveQuota(input) {
    if (!plain(input) ||
        !["credentialId", "providerId", "quotaGroup", "idempotencyKey", "batchId"].every(
          key => typeof input[key] === "string" && input[key].trim()) ||
        input.maximumRequests !== 1 || input.spendCeilingUsd !== 0) {
      throw new TypeError("PDF_PROVIDER_QUOTA_RESERVATION_INPUT_INVALID");
    }
    const timestamp = now();
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new Error("PDF_PROVIDER_QUOTA_CLOCK_INVALID");
    }
    const authorization = await getCredentialAuthorization(input.credentialId);
    const dailyLimit = await getDailyLimit(input.credentialId);
    if (!plain(authorization) || !Number.isSafeInteger(dailyLimit) || dailyLimit < 1 ||
        authorization.credentialReady !== true || authorization.freeUseConfirmed !== true ||
        authorization.modelBenchmarkPassed !== true || authorization.requestBudgetRemaining !== true) {
      return { reserved: false, category: "FREE_QUOTA_NOT_CONFIRMED" };
    }
    const date = new Date(timestamp).toISOString().slice(0, 10);
    const objectName = "provider-quota:" + input.quotaGroup + ":" + date;
    const stub = ledgerNamespace.get(ledgerNamespace.idFromName(objectName));
    if (!stub || typeof stub.fetch !== "function") {
      throw new Error("PDF_PROVIDER_QUOTA_LEDGER_UNAVAILABLE");
    }
    const response = await stub.fetch("https://roboscopia-ledger.internal/quota/provider-reserve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        credentialId: input.credentialId,
        providerId: input.providerId,
        quotaGroup: input.quotaGroup,
        idempotencyKey: input.idempotencyKey,
        batchId: input.batchId,
        dailyLimit,
        now: timestamp,
        credentialReady: authorization.credentialReady === true,
        freeUseConfirmed: authorization.freeUseConfirmed === true,
        modelBenchmarkPassed: authorization.modelBenchmarkPassed === true,
        requestBudgetRemaining: authorization.requestBudgetRemaining === true,
      }),
    });
    let result;
    try { result = await response.json(); }
    catch { throw new Error("PDF_PROVIDER_QUOTA_LEDGER_RESPONSE_INVALID"); }
    if (!response.ok || !plain(result) || result.ok !== true) {
      throw new Error(typeof result?.code === "string"
        ? result.code : "PDF_PROVIDER_QUOTA_LEDGER_REQUEST_FAILED");
    }
    if (result.reserved !== true) {
      return {
        reserved: false,
        category: result.category === "quota_exhausted"
          ? "quota_exhausted" : "reservation_already_consumed",
        remainingRequests: Number.isSafeInteger(result.remainingRequests)
          ? result.remainingRequests : 0,
      };
    }
    return {
      reserved: true,
      billingMode: result.billingMode,
      spendCeilingUsd: result.spendCeilingUsd,
      remainingRequests: result.remainingRequests,
      authorization: result.authorization,
    };
  };
}
