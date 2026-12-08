# File-backed publication runtime

`createFileBackedPublicationRuntime` provides the controller with a durable
hash-chained audit log, a separate durable exception queue, and the injected
publisher. Review queue entries include the deterministic decision ID so retries
are idempotent. Both files must be stored outside the public Pages directory.

This remains a local/single-writer adapter. A future distributed deployment
requires an explicitly selected transactional store and concurrency controls.
No catalogue writer is included in this adapter.

## Owner exception controls

The runtime exposes listQuarantineItems() for a verified queue snapshot and
decideQuarantinedCandidate() for a decision bound to the exact recorded
candidate/decision pair. It re-verifies the hash chain, rejects duplicate
decisions, and requires the injected authorizeOwner callback. A recheck action
also requires enqueueAutomatedRecheck; that callback must only schedule fresh
gate evaluation and must never call the publisher. If either callback is
missing, the relevant action fails closed.
