# Worker Provider Transport

## Purpose

Adds a bounded Cloudflare Workers-compatible transport implementation behind the existing provider adapter contracts. It supports the seven registered credential slots through their fixed HTTPS endpoints and protocol-specific auth headers.

## Execution gates

A request is rejected before secret resolution unless the caller supplies all of the following explicit authorization facts:

- `liveExecutionAuthorized: true`
- `credentialReady: true`
- `freeUseConfirmed: true`
- `taskFamilyApproved: true`
- `modelBenchmarkPassed: true`
- `requestBudgetRemaining: true`
- `spendCeilingUsd: 0`

OpenRouter additionally requires `openRouterFreeRouteConfirmed: true` and the existing adapter enforces only `openrouter/free`. This module does not create or persist those approvals. Production Worker configuration and secrets remain unchanged.

## Transport safeguards

- Fixed registered HTTPS endpoint and secret-binding validation; callers cannot supply arbitrary hosts.
- Secret resolver is called only after all authorization and limit checks pass.
- Secret injected only into the provider-specific header; never put in URL, result, or diagnostics.
- One request only: no automatic retry, redirect following, or provider fallback.
- Abort deadline bounded to 250–30,000 ms (default 12 seconds).
- Response body streamed with a 256 KiB hard cap; malformed JSON is rejected.
- HTTP 402 pauses the credential; HTTP 429 is non-retryable in this layer and Retry-After is capped at five minutes.
- Provider error bodies are never returned or retained.
- Successful responses pass through the existing provider-neutral parser.

## Scope and limitations

The transport is implemented and testable with injected fetch and secret resolvers. CI uses synthetic secrets and mocked HTTP responses only. It does not read Cloudflare secrets, make real provider calls, activate credentials, change runtime flags, spend money, or deploy production. A separate owner-authorized operational change is required before any live request.
