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
