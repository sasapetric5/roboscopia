# Worker Discovery Execution

## Execution path
1. A producer submits a canonical `documentRegistryId`, `sourceId`, and exact `sourcePageUrl`.
2. The ledger claims the job once; duplicate queue deliveries cannot start a second discovery.
3. The Worker resolves the URL against the evidence registry and the explicit source-access registry.
4. Only a unique, verified, source-bound access grant with the global policy enabled can reach the network adapter.
5. The adapter checks robots.txt, same-host redirects, HTTPS, response size, page count, depth, and time bounds.
6. The ledger stores a compact result with page metadata, capture SHA-256 values, PDF candidate URLs, rejection details, and status.

## Current authorization state
The checked-in production access registry remains deliberately default-deny:
- `networkAutomation: false`
- `scraping: false`
- no source grants

Therefore current production queue jobs are held before network access. Synthetic tests use an isolated in-memory grant to prove the authorized execution path; that fixture is not a production authorization.

## Safety boundaries
- A discovered PDF URL is only a candidate; no PDF is downloaded by this path.
- Discovery does not establish `DOWNLOAD`, `PROCESS`, or `PUBLIC_DISPLAY` rights.
- No HTML body is persisted.
- No factual verification, catalog mutation, approval, or publication occurs.
- Ambiguous/interrupted `starting` jobs are not automatically restarted; this avoids duplicate external requests and requires reconciliation.
- A robots denial or unavailable robots.txt fails closed.

## Activation rule
The owner may approve integration and runtime wiring, but each real source grant must still identify the exact registered source, official host, reviewer, date, and documented basis. A general project approval cannot create third-party permissions or override site terms. Global automation flags may only be enabled once the intended source set has valid, reviewed grants.
