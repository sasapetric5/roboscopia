// Roboscopia-only crawler routing. Provider quotas are independent; no shared CEOAI quota is inherited.
// A quota store must provide atomic claim semantics (for example, a Durable Object).
const PROVIDER_ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const JOB_ID = /^[A-Za-z0-9_-]{8,100}$/;

function validProvider(provider) {
  return provider && typeof provider.id === "string" && PROVIDER_ID.test(provider.id) &&
    provider.enabled === true && Number.isSafeInteger(provider.dailyLimit) && provider.dailyLimit > 0 &&
    provider.adapter && typeof provider.adapter.startCrawl === "function";
}

export function normalizeRoboscopiaCrawlUrl(value) {
  try {
    const url = new URL(value);
    let host = url.hostname.toLowerCase();
    if (host.endsWith(".")) host = host.slice(0, -1);
    const labels = host.split(".");
    const ipv4Like = labels.length === 4 && labels.every(label =>
      label.length > 0 && [...label].every(char => char >= "0" && char <= "9"));
    const localSuffixes = ["local", "internal", "lan", "home", "test", "invalid", "onion", "arpa"];
    const localHost = localSuffixes.some(suffix => host === suffix || host.endsWith("." + suffix));
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.host !== host ||
        !host.includes(".") || host === "localhost" || host.startsWith("[") || ipv4Like ||
        host.startsWith("127.") || host.startsWith("10.") ||
        host.startsWith("192.168.") || host.startsWith("169.254.") || localHost) return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/(?:token|key|auth|session|password|secret|signature|sig|cookie)/i.test(key)) url.searchParams.delete(key);
    }
    return url.toString();
  } catch { return null; }
}

function providerOrder(providers, preferredProviderIds = []) {
  const rank = new Map(preferredProviderIds.map((id, index) => [id, index]));
  return providers.filter(validProvider).sort((a, b) =>
    (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
    (Number.isFinite(a.priority) ? a.priority : 100) - (Number.isFinite(b.priority) ? b.priority : 100) || a.id.localeCompare(b.id));
}

/**
 * quotaStore.claim(providerId, UTCDate, jobId, dailyLimit) must be atomic and idempotent.
 * Only definite pre-start failures may fail over. Ambiguous outcomes stop routing to avoid duplicate jobs.
 */
export async function startRoboscopiaCrawl({
  url, jobId, pageLimit = 10, depth = 1, providers = [], quotaStore,
  preferredProviderIds = [], now = () => Date.now()
} = {}) {
  const normalizedUrl = normalizeRoboscopiaCrawlUrl(url);
  if (!normalizedUrl) return { ok: false, code: "CRAWL_URL_REJECTED" };
  if (typeof jobId !== "string" || !JOB_ID.test(jobId)) return { ok: false, code: "INVALID_CRAWL_JOB_ID" };
  if (!Number.isSafeInteger(pageLimit) || pageLimit < 1 || pageLimit > 100 ||
      !Number.isSafeInteger(depth) || depth < 0 || depth > 5) {
    return { ok: false, code: "CRAWL_LIMIT_REJECTED" };
  }
  if (!quotaStore || typeof quotaStore.claim !== "function") return { ok: false, code: "CRAWL_QUOTA_STORE_REQUIRED" };

  const date = new Date(now()).toISOString().slice(0, 10);
  const eligible = providerOrder(providers, preferredProviderIds);
  if (!eligible.length) return { ok: false, code: "NO_CRAWLER_PROVIDER_AVAILABLE" };

  const skipped = [];
  for (const provider of eligible) {
    let claim;
    try {
      claim = await quotaStore.claim(provider.id, date, jobId, provider.dailyLimit);
    } catch {
      return { ok: false, code: "CRAWL_QUOTA_STORE_UNAVAILABLE", providerId: provider.id, skipped };
    }
    if (claim?.duplicate === true) {
      // Idempotency: never start a second provider job for a previously claimed Roboscopia job ID.
      return { ok: false, code: "DUPLICATE_CRAWL_JOB", duplicate: true, providerId: provider.id,
        existingJob: claim.existingJob ?? null, skipped };
    }
    if (!claim?.allowed) {
      skipped.push({ providerId: provider.id, reason: claim?.code || "PROVIDER_DAILY_QUOTA_EXHAUSTED" });
      continue;
    }

    let result;
    try {
      result = await provider.adapter.startCrawl({ url: normalizedUrl, pageLimit, depth, jobId });
    } catch {
      return { ok: false, code: "CRAWL_START_OUTCOME_UNKNOWN", providerId: provider.id, failoverAllowed: false, skipped };
    }
    if (result?.ok === true && typeof result.jobId === "string" && result.jobId.length <= 128) {
      return { ok: true, providerId: provider.id, providerJobId: result.jobId, jobId,
        sourceUrl: normalizedUrl, pageLimit, depth, quotaDate: date, skipped };
    }
    const code = typeof result?.code === "string" ? result.code : "CRAWL_PROVIDER_UNAVAILABLE";
    const definitePreStart = result?.definitePreStartFailure === true ||
      ["CRAWL_AUTH_FAILED", "CRAWL_URL_REJECTED", "CRAWL_PAGE_LIMIT_REJECTED",
       "CRAWL_DEPTH_REJECTED", "CRAWL_RATE_LIMITED", "CRAWL_REQUEST_REJECTED"].includes(code);
    if (!definitePreStart) {
      return { ok: false, code: "CRAWL_START_OUTCOME_UNKNOWN", providerId: provider.id,
        providerCode: code, failoverAllowed: false, skipped };
    }
    skipped.push({ providerId: provider.id, reason: code });
  }
  return { ok: false, code: "NO_CRAWLER_PROVIDER_CAPACITY", skipped };
}

export function getCrawlerProviderStatus(providers = []) {
  return providers.filter(validProvider).map(provider => ({
    id: provider.id, dailyLimit: provider.dailyLimit,
    priority: Number.isFinite(provider.priority) ? provider.priority : 100, enabled: true
  }));
}
