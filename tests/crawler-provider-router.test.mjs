import test from "node:test";
import assert from "node:assert/strict";
import { startRoboscopiaCrawl, getCrawlerProviderStatus } from "../adapters/crawler-provider-router.mjs";

const jobId = "roboscopia-job-0001";
function quotaStore(limits = {}) {
  const used = new Map();
  return { used, async claim(providerId, date, id, limit) {
    const key = providerId + ":" + date;
    const ids = used.get(key) || new Set();
    if (ids.has(id)) return { allowed: true, duplicate: true };
    const effectiveLimit = limits[providerId] ?? limit;
    if (ids.size >= effectiveLimit) return { allowed: false, code: "PROVIDER_DAILY_QUOTA_EXHAUSTED" };
    ids.add(id); used.set(key, ids); return { allowed: true, duplicate: false };
  }};
}
const provider = (id, dailyLimit, startCrawl, priority = 10) => ({
  id, dailyLimit, enabled: true, priority, adapter: { startCrawl }
});

test("routes to preferred enabled provider", async () => {
  const store = quotaStore();
  const providers = [
    provider("browser-run", 5, async () => ({ ok: true, jobId: "cf-123" }), 1),
    provider("crawl4ai", 40, async () => ({ ok: true, jobId: "c4-123" }), 2)
  ];
  const result = await startRoboscopiaCrawl({ url: "https://docs.example.com/start", jobId, providers,
    quotaStore: store, preferredProviderIds: ["crawl4ai"] });
  assert.equal(result.ok, true);
  assert.equal(result.providerId, "crawl4ai");
  assert.equal(result.providerJobId, "c4-123");
});

test("provider quotas are independent", async () => {
  const store = quotaStore({ "browser-run": 1, "crawl4ai": 3 });
  await store.claim("browser-run", "2026-12-05", "previous-job", 1);
  const result = await startRoboscopiaCrawl({ url: "https://docs.example.com", jobId, providers: [
    provider("browser-run", 1, async () => ({ ok: true, jobId: "never" }), 1),
    provider("crawl4ai", 3, async () => ({ ok: true, jobId: "c4-2" }), 2)
  ], quotaStore: store, now: () => Date.parse("2026-12-05T12:00:00Z") });
  assert.equal(result.ok, true);
  assert.equal(result.providerId, "crawl4ai");
  assert.equal(result.skipped[0].reason, "PROVIDER_DAILY_QUOTA_EXHAUSTED");
});

test("does not fail over after an ambiguous provider start", async () => {
  let secondCalled = false;
  const result = await startRoboscopiaCrawl({ url: "https://docs.example.com", jobId, quotaStore: quotaStore(),
    providers: [
      provider("first", 10, async () => { throw new Error("connection reset"); }),
      provider("second", 10, async () => { secondCalled = true; return { ok: true, jobId: "second-job" }; })
    ] });
  assert.equal(result.code, "CRAWL_START_OUTCOME_UNKNOWN");
  assert.equal(result.failoverAllowed, false);
  assert.equal(secondCalled, false);
});

test("fails over only on definite pre-start errors", async () => {
  const result = await startRoboscopiaCrawl({ url: "https://docs.example.com", jobId, quotaStore: quotaStore(),
    providers: [
      provider("first", 10, async () => ({ ok: false, code: "CRAWL_RATE_LIMITED" })),
      provider("second", 10, async () => ({ ok: true, jobId: "second-job" }))
    ] });
  assert.equal(result.ok, true);
  assert.equal(result.providerId, "second");
});

test("rejects unsafe URLs and invalid crawl bounds before quota use", async () => {
  const store = quotaStore();
  const providers = [provider("provider-a", 10, async () => ({ ok: true, jobId: "a" }))];
  assert.equal((await startRoboscopiaCrawl({ url: "http://127.0.0.1", jobId, providers, quotaStore: store })).code, "CRAWL_URL_REJECTED");
  assert.equal((await startRoboscopiaCrawl({ url: "https://192.168.1.10/docs", jobId, providers, quotaStore: store })).code, "CRAWL_URL_REJECTED");
  assert.equal((await startRoboscopiaCrawl({ url: "https://docs.example.com:8443", jobId, providers, quotaStore: store })).code, "CRAWL_URL_REJECTED");
  assert.equal((await startRoboscopiaCrawl({ url: "https://docs.example.com", jobId, pageLimit: 101, providers, quotaStore: store })).code, "CRAWL_LIMIT_REJECTED");
  assert.equal(store.used.size, 0);
});

test("provider status exposes no credentials", () => {
  const providers = [provider("crawl4ai", 25, async () => ({}))];
  assert.deepEqual(getCrawlerProviderStatus(providers), [
    { id: "crawl4ai", dailyLimit: 25, priority: 10, enabled: true }
  ]);
});

test("does not start a second crawl when the job ID was already claimed", async () => {
  const store = quotaStore();
  const providers = [provider("crawl4ai", 10, async () => ({ ok: true, jobId: "provider-job-1" }))];
  const first = await startRoboscopiaCrawl({ url: "https://docs.example.com", jobId, providers, quotaStore: store });
  assert.equal(first.ok, true);
  let secondStartCalled = false;
  const second = await startRoboscopiaCrawl({ url: "https://docs.example.com", jobId,
    providers: [provider("crawl4ai", 10, async () => { secondStartCalled = true; return { ok: true, jobId: "provider-job-2" }; })],
    quotaStore: store });
  assert.equal(second.code, "DUPLICATE_CRAWL_JOB");
  assert.equal(second.duplicate, true);
  assert.equal(secondStartCalled, false);
});
