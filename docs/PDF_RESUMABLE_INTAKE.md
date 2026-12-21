# PDF resumable intake: HTTP Range capability

## Current verified boundary

The current Worker intake downloads a complete PDF into memory, caps it at 4 MiB, and passes the complete byte array to PDF.js. PDF.js currently extracts at most 10 pages per invocation. Page-text batches are persisted privately, but there is not yet a document-wide page cursor or continuation protocol.

## Range capability probe

`worker/pdf-http-range-probe.mjs` probes only `Range: bytes=0-0`. A delivery host is marked range-capable only if it returns HTTP 206, an exact `Content-Range: bytes 0-0/<total>`, exactly one byte, and the PDF signature byte. A server that ignores Range and returns 200 is cancelled immediately and classified as unsupported. Redirects remain HTTPS and same-host only, with at most three hops. The probe captures ETag and Last-Modified as validators; later range requests must pin the same validator and verify the registered whole-document SHA-256 before any extraction is trusted.

This is a capability probe, not yet a replacement for the current full-download parser. In particular, PDF.js `data` mode still requires the complete byte array; page batches alone do not make PDF parsing range-streaming. The next implementation must prove a compatible PDF.js range transport or select an approved bounded storage strategy before increasing document limits.

## Safety

- No source is contacted by this module unless the caller explicitly invokes the probe for a registered delivery URL.
- No PDF content is stored; only byte zero is read.
- No R2 bucket, API credential, provider request, production Worker, or Cloudflare setting is activated.
- Unsupported or inconsistent range behavior is a fail-closed result, not a reason to fall back to an unbounded download.

## Bounded PDF.js range transport (implementation unit)

`worker/pdf-http-range-transport.mjs` implements the custom `PDFDataRangeTransport` adapter used by the installed `pdfjs-serverless 2.1.2` package (PDF.js 6.5.438). It is deliberately an isolated transport unit at this stage; the production intake executor still uses its existing full-buffer path until end-to-end hashing and continuation are integrated.

The adapter requires the exact URL, expected host, total byte length and a stable validator from the prior probe. It uses `If-Range`, rejects redirects and non-206 responses, checks the exact inclusive `Content-Range`, byte length, content type and representation validator, and rejects compressed range bodies. It also enforces chunk alignment, request count, cumulative byte budget, concurrency, per-request timeout, duplicate suppression and overlap rejection. A failed request aborts sibling requests and is surfaced through the configured failure handler so the PDF.js loading task can be destroyed.

The focused Node tests cover valid delivery, duplicate suppression, validator changes, ignored Range responses, malformed ranges, missing validators and byte-budget enforcement. These tests validate the adapter contract; they do not yet prove a full PDF.js parse in Workerd or establish range support for any registered manufacturer host.

## Required integration gates

Before this transport can replace the current executor:

1. Add a Workerd integration test using the exact installed `pdfjs-serverless` package and a synthetic PDF larger than 4 MiB and 10 pages.
2. Prove parser failure propagates when a range fails, without hanging or accepting partial text.
3. Hash the complete document incrementally while pinning the same ETag/Last-Modified across every byte range. Partial page extraction must never be treated as whole-document SHA-256 verification.
4. Persist a manifest and atomic page cursor; only mark complete after exact page coverage with no gaps or overlaps.
5. Resume after queue interruption without repeating completed provider quota reservations.
6. Keep the existing maximum limits until the complete Workerd integration and lifecycle tests pass.

No production source fetch, API provider activation, R2 use, catalog mutation, factual approval or publication is enabled by this change.

## PDF.js range integration probe (PR #85)

`worker/pdfjs-range-extractor.mjs` now passes the bounded transport through the documented PDF.js `range` parameter. It disables streaming and speculative auto-fetch, uses the package's exported `PDFDataRangeTransport`, and destroys the loading task when a range fails. The transport reports a failure instead of allowing the parser to wait indefinitely. The transport constructor marks progressive loading as incomplete so PDF.js can request missing ranges.

The local Workerd compatibility probe has a separate `/extract-range` test route. CI generates an original 12-page synthetic PDF larger than 4 MiB and runs the actual pinned `pdfjs-serverless 2.1.2` parser against bounded range responses. The fixture bytes are supplied to the test Worker as input and sliced by an injected fetch adapter; this proves the PDF.js/Workerd range callback integration, not real manufacturer-host HTTP behavior or production source access.

The existing production intake executor remains unchanged and still uses the 4 MiB / 10-page full-buffer path. The new range extractor is not yet wired into authorized intake. Its output explicitly sets `wholeDocumentSha256Verified: false`; range bytes requested by PDF.js are not a complete-document digest.

## Remaining gates after parser integration

1. Pass the large-PDF Workerd integration CI with the exact pinned parser.
2. Add full-representation byte coverage and an independently verified whole-document SHA-256. Do not treat parser-requested ranges as a complete hash.
3. Persist a representation manifest (URL, total length, strong validator, registered SHA-256) and an atomic page cursor.
4. Prove exact page coverage, no gaps/overlaps, restart/resume, idempotent batch writes, and no duplicate provider quota reservations.
5. Only then wire the range path into the authorized intake executor. Keep existing limits and all rights/evidence/publication gates until that end-to-end path passes.
