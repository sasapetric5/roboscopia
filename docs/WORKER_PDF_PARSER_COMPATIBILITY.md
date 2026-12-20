# Roboscopia Worker PDF.js parser

## Production dependency boundary

The Cloudflare Worker runtime pins the MIT-licensed \`pdfjs-serverless@2.1.2\` dependency in \`worker/package.json\`. The package is scoped to the Worker runtime and does not add a root package manifest or alter the static Pages site's package/build configuration.

The reusable adapter is \`worker/pdfjs-text-extractor.mjs\`. The isolated Workerd compatibility probe and unit tests both call this same adapter, avoiding a separate test-only parser implementation.

## Extraction contract

- Accepts already acquired \`Uint8Array\` bytes only; performs no network fetch.
- Caller remains responsible for explicit DOWNLOAD and PROCESS rights decisions, source/document identity, and SHA-256 binding before calling the parser.
- Maximum PDF size: 4 MiB.
- Maximum pages: 10.
- Maximum extracted text: 1,000,000 characters.
- Reads the PDF text layer only; OCR is disabled.
- Disables PDF.js evaluation and font-face handling.
- Preserves page numbers in the returned text and structured page list.
- Cleans up each page and destroys the PDF document on success or failure.
- Parser errors are normalized; document contents and internal parser details are not returned in error messages.
- Factual verification, catalog mutation, and publication remain false.

## Validation

\`tests/worker-pdfjs-text-extractor.test.mjs\` covers input bounds, signature validation, page and character budgets, page cleanup, document destruction, page-preserving output, and fail-closed policy flags.

The Workerd CI probe uses an original synthetic PDF fixture and the same adapter. This verifies runtime compatibility and extraction behavior; it does not establish production CPU headroom for all PDFs, scanned-document/OCR support, or real-world source permissions.

## Not enabled by this change

No production queue routing, source grants, rights grants, API credentials, R2 bucket, Worker binding, Cloudflare setting, or deployment is activated. The adapter is ready for the next integration step: invoking it only after the existing authorized acquisition and PROCESS-rights/hash checks, then passing its page-preserving output to the existing PDF Intelligence executor.
