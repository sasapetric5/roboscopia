# PDF Intake Handoff

## Purpose

The Worker discovery path now resolves each discovered PDF reference against the canonical evidence-document registry and canonical model/source registry. The resolver creates a bounded handoff descriptor for the separately controlled Node intake pipeline; it does not fetch, store, parse, approve, or publish a PDF.

## Required exact bindings

A candidate is eligible for a handoff only when all of the following are true:

1. The discovered URL is HTTPS and has no embedded credentials or non-default port.
2. `robotsAllowed` is explicitly true from the discovery result.
3. Exactly one registered document matches the exact normalized `downloadUrl`, `documentType: "pdf"`, and canonical `sourceId`.
4. The candidate host exactly matches the registered `deliveryHost` (or `officialHost` when no delivery host is registered).
5. The document identifies exactly one model, and exactly one canonical model record exists.
6. The canonical source record is verified, primary-authority, and explicitly permits processing and automated access.
7. Document-scoped rights evidence is bound to the exact document ID and download URL and explicitly permits `DOWNLOAD`.
8. The same rights evidence explicitly permits `PROCESS` and binds an expected document SHA-256. The downstream pipeline must still compare this with the actual acquired SHA-256 before extraction.

Any missing, duplicate, mismatched, or incomplete binding produces a held result with reason codes. Public URLs, robots permission, registry membership, and open-license labels do not independently grant rights.

## Execution boundary

`resolvePdfIntakeHandoff` is pure and Worker-compatible. A successful result is only `ready_for_authorized_node_intake`; it is not a download instruction to the Worker. The existing Node pipeline remains responsible for the bounded acquisition, actual SHA-256 recomputation, separate `DOWNLOAD` and `PROCESS` rights decisions, parser execution, and evidence binding.

The handoff never implies `PUBLIC_DISPLAY`, factual verification, catalog mutation, or publication. The production registries remain default-deny unless separately and explicitly reviewed and updated by an authorized reviewer.