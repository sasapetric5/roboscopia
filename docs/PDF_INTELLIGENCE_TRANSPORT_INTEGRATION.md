# PDF Intelligence Transport Integration

This module connects one page-preserving PDF batch to the registered provider request builder, gated provider transport and exact-source quote validator.

## Execution sequence

1. Build a provider-specific request for task family `pdf_locator_extraction`.
2. Call exactly one registered credential through `executeProviderRequest`.
3. Parse the provider-neutral response.
4. Validate every claim against the exact extracted page text and require a verbatim quote.
5. Return candidates bound to document ID, source ID, SHA-256 and page locator.

## Fail-closed behaviour

- Provider errors return a blocked batch with no candidates.
- Invalid JSON or a quote not present in the exact page is rejected.
- Candidates remain `candidate_for_review` and `unverified`.
- No factual verification, catalog mutation, rights grant or publication occurs.
- This executor does not select providers, retry, fail over, or create authorization. It requires caller-supplied execution authorization and secret resolver.

## Validation boundary

Tests use injected transport functions, synthetic credentials and mocked HTTP only. They do not call a real provider or read Worker secrets. Live execution remains disabled until separately authorized.
