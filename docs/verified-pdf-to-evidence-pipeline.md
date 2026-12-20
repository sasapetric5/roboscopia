# Verified PDF to Evidence Pipeline

## Executable path

`runVerifiedPdfToEvidencePipeline` composes the existing bounded acquisition executor, Rights Decision Engine, technical evidence parser, and acquisition-to-extraction provenance binder.

1. Resolve one exact candidate against the canonical source and document registries, robots result, official host, and one unique model record.
2. The existing acquisition executor checks exact-document `DOWNLOAD` rights before making the PDF request. HTTPS, same-host redirects, time and byte limits, content type and PDF signature remain enforced.
3. Recompute SHA-256 from the returned bytes and independently evaluate `PROCESS` rights against that exact content hash. The parser is never called unless this separate decision is approved.
4. Parse the acquired bytes with Poppler `pdftotext` using a private temporary file that is removed after extraction. Scanned PDFs remain blocked; OCR is not enabled.
5. Generate unverified candidates with page/line locators and bind every candidate to source ID, document ID and the acquired SHA-256.
6. Return `BOUND_FOR_REVIEW` only when provenance binding succeeds. Empty or malformed extraction output is quarantined.

## Rights and publication boundaries

- `DOWNLOAD` and `PROCESS` are independent operation checks.
- PROCESS rights evidence must include the exact acquired `documentSha256`; a generic license hash or a permission for a different file is insufficient.
- Candidate values remain `extracted_unverified`; no factual approval is performed.
- `PUBLIC_DISPLAY` is not evaluated or implied by this pipeline.
- No canonical registry or catalog is changed, no original PDF is persisted to the repository, and no public publication is performed.
- Human review remains necessary for factual applicability and any unresolved identity, locator, conflict or rights exception.

## Testing

The deterministic tests inject PDF bytes and parser text while exercising the real download gate, PROCESS rights decision, extraction engine, and provenance binder. They verify success, download denial before network access, process denial before parsing, document-hash mismatch, ambiguous model identity, and empty extraction quarantine. No external network, credentials, or paid services are required by tests.


## Runtime separation

The evidence extraction core is separated from its local CLI so Worker-compatible code can import the deterministic text-to-claim engine without importing Node child-process APIs. The verified acquisition pipeline now requires an explicit PDF text-extractor adapter and fails before network access when one is absent. Poppler is isolated in `scripts/poppler-pdf-text-adapter.mjs`, a Node/CI-only adapter that must not be imported by Cloudflare Workers. A Worker-native PDF parser remains a separate implementation task; this refactor does not enable crawler execution or imply Cloudflare runtime compatibility for every dependency.
