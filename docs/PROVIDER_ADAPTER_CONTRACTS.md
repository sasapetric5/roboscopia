# Roboscopia Provider Adapter Contracts

## Scope

The provider adapter layer defines deterministic request and response contracts for the seven registered credential slots:

- NVIDIA Nemotron key 1 and key 2;
- NVIDIA-hosted Kimi as its own credential and quota group;
- Gemini key 1 and key 2;
- Mistral;
- OpenRouter.

NVIDIA, Mistral and OpenRouter use the OpenAI-compatible chat-completions contract. Gemini uses its native `generateContent` request and response shape. All endpoints are fixed HTTPS constants in the adapter module; callers cannot supply arbitrary endpoints.

## Safety boundary

This milestone is contract-only:

- No fetch, HTTP client, transport, retry loop, provider probe or live inference is implemented.
- No API secret is read, inserted or returned. Request descriptors contain only a secret-binding name and an explicit transport-boundary placeholder.
- Every request descriptor reports zero network requests and `executionAuthorized: false`.
- OpenRouter accepts only the `openrouter/free` model alias and disables provider fallbacks in the request body.
- Billing-required responses are terminal for the credential. Rate limits do not trigger immediate retries; Retry-After is capped.
- Response parsing returns only normalized text, finish reason and token usage. Provider response bodies and error payloads are not persisted.
- Adapter readiness does not override the Model Intelligence benchmark, quota, rights, evidence or publication gates.

## Next milestone

A separate transport implementation must be reviewed and authorized before any real provider request. It must inject Worker secrets only at the transport boundary, enforce request deadlines and zero-spend policy, redact diagnostics, and require independently confirmed free quota and a current task-family benchmark. No live test is authorized by this contract PR.
