# Durable PDF integrity manifest

`POST /job/pdf-integrity-manifest` stores a compact, immutable receipt in the existing
`RoboscopiaSpiderLedgerDO`. The record is scoped to the existing PDF intake job and
its active claim; no new Durable Object class, namespace, backend, or storage provider is added.

## Completion contract

The ledger accepts only a complete transport-integrity result:

- exact registered intake identity: job, source, document, canonical HTTPS URL and host;
- total byte length within the existing bounded intake ceiling;
- stable validator type and value (strong ETag or valid Last-Modified);
- 64-character lowercase SHA-256 digest;
- positive bounded range count;
- byte coverage exactly from zero through `totalBytes - 1`;
- `coveredBytes === totalBytes`, `coverageComplete === true`, and status `complete`;
- verification timestamp within the active intake claim lease.

The endpoint rejects partial coverage, mismatched identity, stale claim versions,
malformed hashes, unknown fields and invalid validators. It never accepts an
unverified or pending manifest as complete.

## Persistence semantics

- The write is atomic inside the existing Durable Object transaction.
- Replaying the exact same manifest returns an idempotent duplicate.
- Any different manifest for the same intake job conflicts; a completed digest
  cannot be overwritten.
- `POST /job/pdf-integrity-manifest-get` returns the private stored manifest for
  the matching intake job. The endpoint follows the existing internal ledger
  route convention and is not a public document endpoint.
- The manifest stores metadata only; no PDF bytes or extracted text are persisted.

## Explicit non-goals

This ledger change does not itself fetch manufacturer documents, run the Range sweep,
resume partial sweeps, parse PDF pages, establish factual correctness, grant rights,
mutate the catalog, or publish content. The caller must persist only the result of a
successful complete Range sweep bound to the authorized probe.