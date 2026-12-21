# PDF Intelligence Independent Provider Fallback

## Scope

This unit adds a bounded coordinator for one PDF-intelligence batch. It consumes an execution-enabled runtime plan, attempts providers in deterministic plan order, and moves to a fallback only when the previous attempt failed for an availability reason or its free quota reservation was exhausted.

## Hard gates

- The runtime plan must explicitly be `ready`, `planReady: true`, `executionAllowed: true`, and `mode: "live_authorized"`.
- The task family must be `pdf_locator_extraction`.
- The plan must cap attempts at three and keep paid requests disabled with a USD 0 spend ceiling.
- Every provider attempt must have a unique provider family and a unique quota group.
- A caller-supplied quota adapter must atomically reserve one free request before secret resolution or provider execution. It must bind the reservation to the batch and credential idempotency key.
- A failed attempt consumes its reservation; this module never refunds quota.
- Per-attempt authorization must explicitly confirm credential readiness, free use, task benchmark qualification, and remaining request budget.
- Billing-required results stop the batch. Invalid model output is quarantined as a validation failure and is not hidden by asking another model.
- Only timeout, network/provider availability errors, rate limits, and an explicitly exhausted free quota may move execution to the next independent provider.

## Audit and data handling

The injected audit callback receives compact attempt metadata only: credential id, provider family, quota group, reservation state, remaining request count, result category, and pause/retry flags. It never receives secrets or provider response bodies.

Successful claims retain the existing `candidate_for_review` / `unverified` status. The coordinator never grants rights, verifies facts, mutates canonical catalog data, or publishes content.

## Current activation state

This is a guarded execution component, not permission to activate provider credentials. The current runtime planner remains `plan_only` and returns `executionAllowed: false`; therefore this coordinator rejects the current production plan before quota reservation, secret resolution, or network access. No live provider requests are performed by the tests. A future activation must separately authorize live inference and supply a tested atomic free-quota adapter.

## Validation

Synthetic tests cover independent fallback after timeout, plan-only refusal, provider-family and quota-group independence, billing-required stop, invalid output stop, quota exhaustion, and missing authorization/dependencies.
