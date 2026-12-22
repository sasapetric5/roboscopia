# Authorized PDF Range Integrity Intake

## Purpose

The authorized PDF intake queue performs a complete-document integrity pass before PDF.js parsing or evidence-candidate generation. The Range sweep is bound to a canonical, rights-authorized source/document handoff; queue message URLs are not trusted as independent authority.

## Processing order

1. Resolve the candidate through the registered source and document records. A handoff that is not `ready_for_authorized_node_intake` remains held.
2. Probe the registered HTTPS delivery URL with `Range: bytes=0-4`. Require an exact `206`, a matching `Content-Range`, PDF/octet-stream content type, identity encoding, a PDF signature, and a usable strong ETag or valid Last-Modified validator.
3. Run `hashPdfByCompleteRangeSweep` over the complete representation. Ranges are sequential, exact, bounded, and protected by `If-Range`; every response must preserve the probed validator, total length, host, content encoding, and exact byte coverage.
4. Persist the immutable manifest through the existing per-job `ROBO_SPIDER_LEDGER` Durable Object. The ledger checks the active intake claim/lease and canonical job source, document, URL, and host before accepting the manifest.
5. Compare the complete SHA-256 with the registered document digest. A mismatch is held and never reaches parsing.
6. For parser-sized documents, pin the bounded parser fetch to the same probed validator (`If-Match` for strong ETag, otherwise `If-Unmodified-Since`). The existing executor independently verifies the registered SHA-256 before PDF.js parsing.
7. Extraction remains unverified and review-bound. This integration does not approve facts, mutate the canonical catalog, grant display rights, or publish content.

## Bounds and current limitation

- Integrity sweep maximum: 32 MiB, with the Range module's per-request, request-count, and total-time limits.
- Existing PDF.js parser memory limit: 4 MiB.
- A document larger than the PDF.js limit can receive a complete integrity manifest, but is returned as held with `PDFJS_BUFFER_LIMIT_EXCEEDED`. It is not buffered into memory or parsed by an alternate, unverified path. A separate bounded/streaming parser integration is required before those documents can proceed to extraction.
- A source that ignores Range, changes representation, redirects unexpectedly, returns invalid ranges, lacks a usable validator, or exceeds the integrity bounds fails closed.

## Retry and immutability

A retry probes the current representation again. An existing manifest is reusable only when job, source, document, canonical URL/host, total byte length, validator type/value, complete coverage, and manifest shape all match. A conflict is held; the existing manifest is never overwritten. When no manifest exists, the complete sweep is repeated and the write is fenced by the current intake lease.

The manifest is stored in the existing per-job Durable Object. The ledger's job storage is subject to its seven-day job TTL; this is operational job evidence, not a permanent archival record.

## Test boundary

Queue integration tests use synthetic local PDF fixtures and the real Durable Object class with in-memory storage. They verify successful complete coverage/manifest persistence and rejection when the representation validator changes between hashing and parser acquisition. No live manufacturer document is fetched by these tests.
