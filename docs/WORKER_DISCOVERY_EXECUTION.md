# Worker Discovery Execution

## Execution path
1. A producer submits a canonical `documentRegistryId`, `sourceId`, and exact `sourcePageUrl`.
2. The ledger claims the job once; duplicate queue deliveries cannot start a second discovery.
3. The Worker resolves the URL against the evidence registry and the explicit source-access registry.
4. Only a unique, verified, source-bound access grant with the global policy enabled can reach the network adapter.
5. The adapter checks robots.txt, same-host redirects, HTTPS, response size, page count, depth, and time bounds.
6. Evidence Intake creates deterministic candidate IDs for captured source pages (bound to capture SHA-256) and document references (bound to source ID and URL). The ledger stores these candidates with metadata, rejection details, and status.

## Current authorization state
The checked-in production access registry remains deliberately default-deny:
- `networkAutomation: false`
- `scraping: false`
- no source grants

Therefore current production queue jobs are held before network access. Synthetic tests use an isolated in-memory grant to prove the authorized execution path; that fixture is not a production authorization.

## Safety boundaries
- A discovered PDF URL is only a candidate; no PDF is downloaded by this path.
- Discovery candidates are unverified intake records only. They do not establish `DOWNLOAD`, `PROCESS`, or `PUBLIC_DISPLAY` rights, and cannot enter the public catalogue.
- No HTML body is persisted.
- No factual verification, catalog mutation, approval, or publication occurs.
- Interrupted `starting` jobs become reclaimable only after the two-minute lease expires. A newer claim version fences off late results from an older worker. Active duplicate deliveries retry after the remaining lease instead of being acknowledged.
- A robots denial is terminal for the affected path. If robots.txt cannot be fetched, the job remains fail-closed and is retried by the queue; source-page requests are never attempted until robots policy can be read.

## Activation rule
The owner may approve integration and runtime wiring, but each real source grant must still identify the exact registered source, official host, reviewer, date, and documented basis. A general project approval cannot create third-party permissions or override site terms. Global automation flags may only be enabled once the intended source set has valid, reviewed grants.
