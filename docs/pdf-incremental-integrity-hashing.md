# Incremental PDF integrity hashing

`worker/incremental-sha256.mjs` provides a streaming SHA-256 implementation for Worker
readable streams. It hashes each supplied byte exactly once and retains only the SHA-256
state and a single 64-byte block; it does not concatenate or buffer the document.

`hashPdfByteStream(body, { expectedBytes, maxBytes })` is deliberately strict:
- the expected representation length must be known and bounded;
- short bodies, bodies longer than the probed representation, invalid chunks and
  configured-size overruns fail closed;
- the returned digest is marked complete only after EOF and exact byte-count equality;
- callers must bind the stream to the same URL, validator and representation established
  by the authorized Range capability probe.

This is a hashing primitive, not yet a complete Range-based document intake flow. The
caller must still ensure that every byte of the representation is covered in order,
without gaps or overlaps, and that the validator remains unchanged across the complete
read. PDF.js page extraction does not guarantee complete byte coverage. Durable manifest,
resumable cursor, range-sweep orchestration and integration into the authorized intake
executor remain separate follow-up work.

The module does not perform network requests, rights decisions, persistence, factual
verification, catalog mutation or publication.
