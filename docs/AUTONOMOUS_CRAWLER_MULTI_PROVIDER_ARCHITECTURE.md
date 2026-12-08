# Roboscopia independent multi-provider crawler architecture

## Decision

Roboscopia reuses proven design patterns and the bounded Spider job lifecycle from CEOAI-WORKER, but it does not inherit CEOAI's shared application allowlist or its five-start account-wide quota. Roboscopia has its own provider registry, queue/ledger namespace, credentials, usage accounting and policy.

Do not raise or remove CEOAI's shared global quota: that quota protects other applications sharing the CEOAI Worker and its Cloudflare Browser Run account. Roboscopia's capacity is the sum of the actual limits of its independently configured providers, not an invented unlimited quota.

## Provider routing

The adapters/crawler-provider-router.mjs module provides a provider-neutral start interface. Each configured provider declares a stable ID, enabled state, provider-specific daily limit, priority and an adapter implementing startCrawl.

The quota store must implement an atomic, idempotent claim(providerId, UTCDate, jobId, dailyLimit). Production should implement this with a Roboscopia-owned Durable Object or equivalent transactional store. Cloudflare KV alone is not an atomic counter and must not be used for quota claims.

Provider credentials are secrets and must never be stored in source control, registry JSON, crawl results or logs. The provider registry contains only non-secret configuration and secret binding names.

## Failover safety

- Fail over only when the provider returns a definite pre-start failure (for example a rate limit or rejected request).
- A timeout, connection reset or ambiguous response may mean the provider accepted the crawl. Mark the job start_unknown; do not submit it to another provider automatically.
- Provider quotas are independent. Exhausting Browser Run does not block another configured provider.
- Never claim that a provider is available until its adapter, credentials, quota policy and current terms have been verified.
- Respect each provider's actual free-tier terms, rate limits, robots rules, terms of service and content-use restrictions. Multiple API keys for the same provider do not multiply an account-level free quota unless that provider's terms explicitly allow it.

## Trust and publication

All crawler output is untrusted_reference. Discovery is not verification, a licence or permission to redistribute. Results flow into Roboscopia Source Registry, identity resolution, evidence extraction/matching and Rights Engine. Publication remains blocked unless every required gate passes. Crawler adapters never write to the public catalogue.

## Reuse from CEOAI-WORKER

Reuse its bounded request validation, asynchronous queue/poll lifecycle, durable job ledger, idempotency, retry/DLQ handling and sanitized result envelope. Keep CEOAI's shared quota and application isolation unchanged. Implement a separate Roboscopia queue and ledger before production activation.

## Current implementation boundary

The provider-neutral routing adapter and unit tests are an orchestration foundation. It does not yet configure external providers, provision Cloudflare resources, run a queue consumer, store durable quota claims, or activate crawling. Those require provider-by-provider verification and a separate deployment gate.

## Duplicate crawler pages

Crawler intake removes repeated captures only when their normalized HTTPS URLs are exactly equal after fragment removal and their page-level robots authorization evidence is identical (allow/deny state, checked-at timestamp and expiry). The first matching occurrence is retained; later occurrences are recorded with their original candidate ID and the retained candidate ID. Attempts with different robots evidence remain separate, so a denied or stale authorization attempt cannot suppress a later independently authorized capture. Identical text at different URLs is not collapsed, because distinct publishers and provenance must remain distinguishable. Duplicate accounting is metadata only and does not verify source identity, rights, facts or publication eligibility.
