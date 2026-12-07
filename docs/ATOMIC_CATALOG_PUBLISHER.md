# Atomic catalog publisher

This module adds a concrete, fail-closed JSON catalog writer.

- Requires an explicit readiness result with all ten named publication gates passed.
- Requires the SHA-256 of the catalog used during readiness evaluation; stale catalog state is rejected.
- Requires a separate lock file path, intended for private storage outside the public site.
- Never overwrites an existing record ID. Exact retries are idempotent; conflicting payloads are rejected.
- Validates the complete next catalog before writing.
- Uses a same-directory temporary file, fsync, atomic rename, directory fsync and read-back hash/content verification.

The module does not fetch or approve evidence, grant media rights, commit to Git or deploy Cloudflare Pages. The caller must supply the canonical catalog validator. PAROL6 remains process-only. The lock implementation is single-host; a distributed publisher needs a transactional lock service and is intentionally out of scope.
