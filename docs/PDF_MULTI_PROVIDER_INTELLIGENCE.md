# Multi-Provider PDF Intelligence Adapter

## Purpose

Prepare extracted PDF page text for task-specific AI analysis across the existing seven provider credential slots. This is an offline adapter contract and validation layer; it is not a live provider transport.

## Flow

1. Accept only an already acquired document identity: document ID, canonical source ID, SHA-256 and ordered extracted pages.
2. Split text into deterministic batches of at most four pages and 16,000 characters. A page is never silently truncated.
3. Build a provider-specific request using the existing fixed-endpoint adapter contract. The prompt asks for verbatim quotations and page numbers.
4. Validate model output against the exact batch. A claim is accepted only if its quoted text is an exact substring of the claimed extracted page.
5. Emit unverified candidates bound to document ID, source ID, SHA-256 and page/quote locator.

## Safety boundaries

- No fetch, API call, credential read, retry, quota consumption or live inference.
- OpenRouter remains restricted to `openrouter/free`.
- Provider request descriptors remain plan-only and report zero network requests.
- AI output is never factual approval. Candidates remain `candidate_for_review` and `unverified`.
- No public display rights are granted; no catalog mutation or publication occurs.
- Upstream acquisition must already have passed document-scoped DOWNLOAD and PROCESS rights. This adapter does not grant or infer either right.
- Exact quote matching prevents fabricated locators but does not prove the claim is technically correct.

## Limits

- Up to 200 pages and 1,000,000 extracted characters per input.
- Up to four pages and 16,000 characters per batch.
- A page larger than the batch limit is held; no truncation is performed.
- Up to 100 claims per batch, with bounded field and quote lengths.

## Next gate

A separate live transport and quota-state implementation requires explicit owner authorization, verified free quota, task-family benchmark qualification, secret injection at the transport boundary, request deadlines, redacted diagnostics, and zero-spend enforcement. This PR intentionally does not perform provider requests.
