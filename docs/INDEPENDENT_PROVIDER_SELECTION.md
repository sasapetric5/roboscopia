# Independent Provider Selection

## Purpose

The runtime planner may list a primary provider and a bounded fallback sequence only when each attempt is independently backed by both a different provider family and a different quota group.

## Independence rule

A fallback is rejected with `FALLBACK_NOT_INDEPENDENT` if either its `providerId` or its `quotaGroup` has already appeared in the planned sequence. A second API key on the same provider/account is not independent capacity. NVIDIA-hosted Kimi and NVIDIA-hosted Nemotron remain the same provider family even though they use separate credential and quota groups.

## Safety boundaries

- The planner is deterministic and plan-only; it does not call providers or read secret values.
- Existing task-specific benchmark, credential readiness, explicit free-use, quota, health and adapter gates remain mandatory for every candidate.
- Paid requests remain disabled and the spend ceiling remains exactly USD 0.
- The runtime remains disabled unless the separate live-execution authorization is explicitly supplied.
- Fallback ordering is bounded by the configured maximum attempt count (currently 3); invalid limits are rejected before a plan is built.
- A plan is not a factual verification, evidence approval, catalog mutation or publication authorization.

## Validation

Synthetic tests cover same-provider/different-quota rejection, different-provider/same-quota rejection, and a genuinely independent Mistral fallback.