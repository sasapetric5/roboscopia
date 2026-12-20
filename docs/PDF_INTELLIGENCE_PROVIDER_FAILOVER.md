# PDF Intelligence: independent provider failover

New module: ai/pdf-intelligence-failover-executor.mjs. It composes the deterministic runtime plan with the existing single-provider PDF executor.

## Contract

- The supplied plan must be ready, contain one to three attempts, and retain spendCeilingUsd = 0 plus allowPaidRequests = false.
- The executor independently rechecks that every attempt has a unique provider family and quota group. A second key for the same provider/account is not fallback capacity.
- Requests run sequentially. A fallback is considered only for an explicitly retryable failure, a credential pause/billing condition, or a recognized quota/rate-limit/timeout/network/provider failure.
- Invalid JSON, invalid claims, and fabricated source quotes stop the sequence; they are not hidden by trying another model.
- Every credential still needs its own explicit transport authorization from authorizationForCredential. The plan does not grant live execution or bypass secret, free-use, benchmark, health, quota, or task-family gates.
- Provider responses remain source-bound, unverified review candidates. This module cannot approve evidence, mutate catalogs, grant display rights, or publish.

## Runtime status

This is an integration module with injected dependencies and tests. It does not activate providers, install secrets, create source grants, or turn on production execution. Live operation remains disabled until separately authorized and all credential/quota/benchmark gates pass.
