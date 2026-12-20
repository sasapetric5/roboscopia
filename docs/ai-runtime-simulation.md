# Runtime Simulation & Circuit Breaker

This milestone adds a deterministic offline simulator for the seven Roboscopia credential slots. It models per-request and total deadlines, circuit open/cooldown/half-open recovery, shared quota groups, provider failures and fallback selection.

## Safety
- Supplied outcome data only: no fetch, timer, HTTP client, provider SDK or callback is invoked.
- Live inference is explicitly forbidden; simulation must be enabled separately.
- Spend ceiling is USD 0 and paid requests are forbidden.
- Secret values, binding names and simulated response bodies are excluded from diagnostics and state.
- A candidate must pass registry, adapter, free-quota, health and task-specific benchmark gates.
- Fallback requires a different provider family and a different quota group. A second key under the same account is not independent capacity.
- Billing-required responses pause that credential; rate limits do not trigger immediate retries.
- Circuit state is per credential; quota usage is grouped by account.
- Results never authorize live inference, factual/evidence approval, catalog mutation or publication.

## Account groups
NVIDIA Nemotron keys share nvidia-account; Gemini keys share gemini-account; Kimi uses nvidia-kimi-account; Mistral and OpenRouter each use their own account group.

## Next step
Real transport remains a separate milestone requiring explicit owner approval, Worker-secret installation approval, provider-specific free-tier confirmation and current benchmark qualification.


## Provider quota accounting hardening

The offline simulator charges one simulated quota unit for every dispatched provider attempt, not only successful responses. Timeouts and provider errors may still consume a provider request allowance. Cumulative per-quota-group usage is checked before each subsequent attempt, so an exhausted group is not reused. This is a conservative simulation model; provider-specific billing semantics must still be verified before any live transport is authorized.

The simulator remains offline-only: zero network requests, zero credential reads, zero spend authorization, and no evidence approval, catalog mutation or publication.
