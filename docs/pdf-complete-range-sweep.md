# Complete PDF HTTP Range sweep and SHA-256

`worker/pdf-complete-range-sweep.mjs` adds a sequential full-representation hashing
pass. It is deliberately separate from PDF.js's demand-driven page range transport:
page extraction may omit bytes, while an integrity digest requires complete ordered
coverage.

## Contract

- Caller must supply the exact URL, expected host, total byte length and validator from
  a successful authorized Range capability probe.
- Prefer a strong ETag. If unavailable, an explicit Last-Modified validator is accepted.
  Every request sends `If-Range` and every response must repeat the exact validator.
- Requests are sequential, contiguous, non-overlapping ranges from byte zero through
  `totalBytes - 1`. Each response must be HTTP 206 with exact Content-Range, exact body
  length, identity encoding and an allowed PDF content type.
- Redirects and servers that ignore Range are rejected. The first byte must be the PDF
  signature marker. Any timeout, changed validator, short/long body or malformed response
  aborts the sweep; no digest is returned.
- Each received chunk is fed directly to IncrementalSha256. The whole document is never
  buffered. Request count, chunk size, total bytes, per-range timeout and total elapsed
  time are bounded.

## Deliberate limits

This module does not perform source discovery, rights decisions, durable persistence,
resumable cursor management, PDF.js parsing, factual verification, catalog mutation or
publication. A failed sweep must restart from byte zero; it does not serialize SHA state.
The returned digest is only a complete transport-integrity measurement for the exact
representation bound by the caller's probe, not factual approval or publication permission.
