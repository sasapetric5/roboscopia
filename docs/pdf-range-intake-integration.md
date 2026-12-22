# Authorized PDF Range Integrity Intake

## Purpose

The authorized PDF intake queue performs a complete-document integrity pass before PDF.js parsing or evidence-candidate generation. The Range sweep is bound to a canonical, rights-authorized source/document handoff; queue message URLs are not trusted as independent authority.

## Processing order

1. Resolve the candidate through the registered source and document records. A handoff that is not `ready_for_authorized_node_intake` remains held.
2. Probe the registered HTTPS delivery URL with `Range: bytes=0-4`. Require an exact `206`, a matching `Content-Range`, PDF/octet-stream content type, identity encoding, a PDF signature, and a usable strong ETag or valid Last-Modified validator.
3. Run `hashPdfByCompleteRangeSweep` over the complete representation. Ranges are sequential, exact, bounded, and protected by `If-Range`; every response must preserve the probed validator, total length, host, content encoding, and exact byte coverage.
4. Persist the immutable manifest through the existing per-job `ROBO_SPIDER_LEDGER` Durable Object. The ledger checks the active intake claim/lease and canonical job source, document, URL, and host before accepting the manifest.
5. Compare the complete SHA-256 with the registered document digest. A mismatch is held and never reaches parsing.
6. For documents above 4 MiB, re-check PROCESS rights, then use the bounded PDF.js Range transport with the exact same validator (`If-Range`) and a maximum of 10 pages / 1 MiB text. The executor accepts these pages only with the complete, identity-matched manifest and still performs its own PROCESS-rights decision.
7. For documents at or below 4 MiB, retain the original bounded full-buffer parser path, pin its fetch to the probed validator, and independently verify the registered SHA-256 before parsing.
8. Extraction remains unverified and review-bound. This integration does not approve facts, mutate the canonical catalog, grant display rights, or publish content.

## Bounds and current limitation

- Integrity sweep maximum: 32 MiB, with the Range module's per-request, request-count, and total-time limits.
- Whole-buffer PDF.js parser memory limit: 4 MiB.
- Documents larger than 4 MiB and no larger than 32 MiB use the bounded PDF.js HTTP Range transport after the complete SHA-256 manifest matches the registered document digest. The parser receives the exact probed ETag/Last-Modified validator and validates each response before delivering bytes to PDF.js.
- The authorized range path is capped at 10 pages and 1 MiB extracted text. The existing intelligence builder further caps batches at 2 pages and 12,000 characters. Page-count overflow (`PDF_PAGE_COUNT_OUT_OF_BOUNDS`) and extracted-text overflow (`PDF_EXTRACTED_TEXT_TOO_LARGE`) are held; content is not truncated or partially published.
- Range-extracted pages are passed to the same PROCESS-rights, evidence extraction, batch persistence, and review-bound report path. The whole PDF is never assembled into a single buffer on this path.
- A source that ignores Range, changes representation, redirects unexpectedly, returns invalid ranges, lacks a usable validator, or exceeds the integrity bounds fails closed.

## Retry and immutability

A retry probes the current representation again. An existing manifest is reusable only when job, source, document, canonical URL/host, total byte length, validator type/value, complete coverage, and manifest shape all match. A conflict is held; the existing manifest is never overwritten. When no manifest exists, the complete sweep is repeated and the write is fenced by the current intake lease.

The manifest is stored in the existing per-job Durable Object. The ledger's job storage is subject to its seven-day job TTL; this is operational job evidence, not a permanent archival record.

## Test boundary

Queue integration tests use synthetic PDF-signature payloads, an injected range-parser boundary, and the real Durable Object class with in-memory storage. The separate Workerd compatibility suite exercises the actual PDF.js Range parser against a generated multi-page PDF. They verify successful complete coverage/manifest persistence, large-file Range parsing without whole-buffer parser invocation, ten-page fail-closed behavior, and rejection when the representation validator changes between hashing and parser acquisition. No live manufacturer document is fetched by these tests.
