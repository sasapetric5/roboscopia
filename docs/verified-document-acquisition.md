# Verified Document Acquisition

The bounded PDF acquisition executor can now receive canonical source and document registries through explicit dependency injection. When registries are not supplied, the existing repository-local registry loading behavior is preserved.

## Execution contract

- The candidate must bind exact source ID, document ID, URL, and official host.
- The canonical Rights Decision Engine must approve the exact `DOWNLOAD` operation before the document request is made.
- Requests remain HTTPS-only, same-host across redirects, time-bounded, byte-bounded, and PDF-signature checked.
- The returned acquisition metadata binds the actual SHA-256, byte size, source/document IDs, rights decision, and rights-evidence hash.
- The executor returns bytes and a receipt-like metadata object only; it does not write to the canonical catalog, grant processing rights, approve evidence, or publish.

## Testing

Tests use injected registries and mocked HTTP responses. They verify successful exact-document acquisition, pre-request rights denial, cross-host redirect rejection, and content-type/signature rejection. No external network request or production credential is used.
