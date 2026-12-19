# Model Intelligence Runtime Readiness

## Purpose

This layer defines a deterministic, fail-closed execution plan for task-specific model routing. It is the boundary between the offline benchmark evaluator and any future live provider adapter.

## Current implementation

- `ai/model-runtime-readiness.mjs` creates a plan only; it does not send HTTP requests. It always returns `executionAllowed: false`; `planReady` means only that prerequisites are satisfied, not that inference can run.
- Runtime activation and live inference authorization are separate explicit flags and both default to false.
- Every candidate must pass the provider registry gates, have a task-specific `winner_supported` benchmark result, have healthy provider state, confirmed free quota and a zero-dollar spend ceiling.
- A provider adapter must be explicitly present. Missing adapters block execution.
- Candidate attempts are deterministic and bounded by the configured maximum.
- HTTP 402 / billing-required responses disable that credential. Rate-limit responses are not retried immediately; Retry-After is capped.
- Paid requests and paid fallback are structurally prohibited.

## Required benchmark input

The planner consumes one task-family summary returned by `aggregateBenchmarkRuns`. A model qualifies only when it is the declared `winner_supported` winner and its sample, pass and quality-sample counts all meet the summary's `minimumCases`.

## Safety boundary

This PR does not:
- read or install API secrets;
- call NVIDIA, Gemini, Mistral or OpenRouter;
- activate a provider or change Cloudflare Worker configuration;
- enable live inference, spend money, or exceed the OpenRouter $0 cap;
- alter the canonical catalog, approve evidence or publish content.

The next separate milestone is provider-specific adapter implementation and contract tests using injected/mock transports. Live endpoint probes and credential installation require explicit owner approval.
