# File-backed publication runtime

`createFileBackedPublicationRuntime` provides the controller with a durable
hash-chained audit log, a separate durable exception queue, and the injected
publisher. Review queue entries include the deterministic decision ID so retries
are idempotent. Both files must be stored outside the public Pages directory.

This remains a local/single-writer adapter. A future distributed deployment
requires an explicitly selected transactional store and concurrency controls.
No catalogue writer is included in this adapter.
