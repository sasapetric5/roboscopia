# Roboscopia Spider Queue and Ledger integration

## Separation from CEOAI

Roboscopia uses its own Cloudflare Queue binding and its own Durable Object namespace/class. It does not bind to CEOAI's `SPIDER_QUEUE`, `SPIDER_LEDGER`, app allowlist, Browser Run token, or shared five-start quota.

Planned Roboscopia bindings (not yet provisioned or deployed):

- Queue producer/consumer binding: `ROBO_SPIDER_QUEUE`
- Durable Object namespace: `ROBO_SPIDER_LEDGER`
- Durable Object class: `RoboscopiaSpiderLedgerDO`
- Provider credentials: provider-specific secret bindings, added only after account/terms review.

The Durable Object namespace is isolated by names:
- `job:<UUID>` stores one immutable request identity and its state lifecycle.
- `quota:<providerId>:<UTC-date>` stores that provider's atomic daily quota claims.

Do not reuse the CEOAI Durable Object class or namespace. Do not inherit the CEOAI global or per-app quota. A provider's actual account-level allowance remains authoritative; multiple keys for one account do not create extra quota.

## Job lifecycle

`enqueueRoboscopiaCrawl` validates the HTTPS seed URL and request bounds, claims the idempotent job record, then sends a bounded queue message. A still-queued duplicate can be safely re-enqueued if the initial Queue send failed; duplicate messages cannot start a second crawl.

`createRoboscopiaSpiderQueueHandler`:
1. Loads the canonical job record.
2. Requires an injected Source Registry authorizer before any crawler request.
3. Moves the job from `queued` to `starting`.
4. Calls the provider-neutral router with the Roboscopia-only quota store.
5. Records `running`, `failed`, or `start_unknown`.
6. Never automatically replays a provider start after an ambiguous response or queue redelivery during `starting`.

The ledger enforces valid state transitions, payload identity, bounded IDs, atomic provider/day quota claims, TTL cleanup and a durable dead-letter audit envelope.

## Retry, dead-letter and recovery policy

- Queue delivery retries use exponential delays of 30, 60, 120, 240 and 480 seconds (capped at 900 seconds).
- The Worker Queue consumer configuration sets `max_retries = 5`; Cloudflare transfers exhausted messages to the Roboscopia-only `roboscopia-spider-dead-letter` queue.
- The dead-letter consumer stores a minimal envelope (job ID, configured retry limit, error code, state at receipt and timestamp) in the job's Durable Object. It does not copy crawled page text into the ledger.
- A queued job can be recovered with its original UUID only when its queue send was not confirmed. Duplicate delivery remains idempotent.
- A job found in `starting` during recovery becomes `start_unknown`; it is never automatically restarted or failed over because the provider may already have accepted the request.
- Recovery is currently a per-job operation. A scheduled stale-job scanner and provider status reconciliation are not implemented yet.

## Worker source configuration

`wrangler.toml` and `worker/roboscopia-worker.mjs` define a separate Roboscopia Worker, Durable Object migration, Queue producer/consumer and dead-letter consumer. This is source configuration only: queues and the Durable Object namespace have not been provisioned, and the Worker has not been deployed. Its default queue handler deliberately retries instead of starting crawls until verified provider adapters and the canonical Source Registry/robots authorizer are composed through `createRoboscopiaWorkerQueueHandlers`. The health endpoint reports `crawlExecutionEnabled: false`.

## Source Registry, Evidence Engine and Rights Engine

`authorizeRoboscopiaCrawlSeed` requires an exact canonical Source Registry URL, verified primary authority, reviewed `automatedAccessPermitted: true`, and an independent positive robots-policy result. Unknown or ambiguous sources fail closed.

Completed crawler records pass through `prepareCrawlerEvidenceIntake`:
- unregistered URLs become Source Registry proposals, not canonical sources;
- exact registered-source matches are retained as references;
- the canonical Rights Decision Engine evaluates `PROCESS` against document-scoped rights evidence;
- the Technical Evidence Extraction Engine runs only when the Rights Engine returns `APPROVED` or `RESTRICTED`;
- otherwise text is not retained in the intake report and the candidate remains quarantined;
- factual verification, human review, publication readiness and catalogue mutation remain separate gates.

Crawler output is always untrusted reference material. A crawler hit, manufacturer domain, model-name match, or AI summary is not proof of a specification and is never publication approval.

## Current implementation boundary

The Roboscopia queue producer/consumer, Durable Object ledger, provider quota adapter, bounded retry/dead-letter/recovery logic, Worker entry point/configuration and rights-gated source-intake adapter are source-code foundations. Cloudflare queues and Durable Object namespace are not provisioned; the Worker is not deployed; no real provider credentials/adapters are configured. The default Worker deliberately cannot start a crawl. No crawler has been activated and no public catalogue records have been changed.

Before activation:
1. Add a Roboscopia Worker entry point and bindings without modifying CEOAI.
2. Implement and test provider-specific start/status/results adapters, including bounded polling and dead-letter handling.
3. Wire the canonical Source Registry and robots policy authorizer.
4. Add a controlled evidence-package writer that preserves source/document hashes and locators.
5. Verify provider terms, quotas, account ownership and secret bindings.
6. Run the full CI suite and inspect artifacts.
7. Obtain explicit deployment approval and deploy only after all gates pass.
