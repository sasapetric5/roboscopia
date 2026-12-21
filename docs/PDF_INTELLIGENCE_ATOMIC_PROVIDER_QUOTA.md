# PDF Intelligence Atomic Provider Quota Ledger

## Purpose
This unit adds a Roboscopia-owned Durable Object reservation endpoint for PDF-intelligence provider attempts. It is separate from the existing crawler job quota and is scoped by provider quota group and UTC date.

## Reservation contract
- The caller addresses one Durable Object by `provider-quota:<quotaGroup>:<UTC date>`, serializing all workers that share the same quota group and day.
- A reservation consumes exactly one request from the configured daily free-request budget.
- The idempotency key is bound to credential id, provider id, and batch id.
- Replaying the same idempotency key never returns a second executable reservation.
- Reusing an idempotency key for a different batch or credential is a conflict.
- Exhausted quotas return a blocked result; no paid fallback is permitted.
- Credential readiness, free-use confirmation, benchmark qualification and remaining budget must all be affirmatively supplied by the trusted runtime authorization adapter. Missing facts fail closed.
- Reservation state is retained for the existing short quota-ledger TTL.

## Integration
`createPdfProviderQuotaReservation` adapts the Durable Object binding to the `reserveQuota` contract used by the bounded PDF fallback coordinator. The runtime supplies trusted per-credential authorization and daily free-use limits. The adapter never reads secrets and never performs provider network requests.

## Safety boundary
This is quota accounting, not permission to enable inference. The production runtime plan remains `plan_only` with `executionAllowed: false`. No API keys, secret bindings, provider activation, paid requests, catalog mutation, factual approval, rights grants, or publication are introduced.

## Tests
Synthetic tests cover one-shot idempotency, quota exhaustion, independent groups, authorization refusal, conflict detection, and the adapter's Durable Object routing.
