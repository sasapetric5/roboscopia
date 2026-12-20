# Worker PDF Parser Compatibility Probe

## Purpose

This isolated proof-of-compatibility checks whether the pinned MIT-licensed \`pdfjs-serverless\` package can extract a small, original synthetic PDF inside Cloudflare's local Workerd runtime. It addresses the Node-only Poppler limitation without changing the production Worker.

## Scope and safeguards

- The probe is a separate Worker entrypoint and separate Wrangler configuration.
- \`pdfjs-serverless@2.1.2\` and \`wrangler@4.86.0\` are installed ephemerally in CI with no package manifest or lockfile change. They are not production dependencies.
- The fixture is generated locally from original synthetic content; no manufacturer PDF or third-party document is fetched.
- Input is capped at 4 MiB, extraction at 10 pages and 1,000,000 characters.
- Only the PDF text layer is read. OCR is disabled.
- The result explicitly keeps factual verification, catalog mutation and publication false.
- No production Worker route, queue, Durable Object, secret, binding, R2 bucket, source grant, rights grant or deployment is changed.

## CI acceptance criteria

The workflow starts local Workerd, checks its health endpoint, sends the two-page synthetic PDF, and verifies page count and representative text from both pages. It also checks the non-publication policy flags.

## Important limitation

Local Workerd compatibility does not prove that a document will fit the Cloudflare Free plan's production CPU budget. It does not prove OCR support, scanned-PDF support, large-document suitability, or real-world source permissions. A separate bounded production-runtime evaluation is required before routing real intake jobs to this parser.

## Next integration gate

Only after this probe passes should the owner approve adding the parser as a production Worker dependency. Integration must then reuse the existing verified acquisition, DOWNLOAD/PROCESS rights, SHA-256 binding, PDF-intake ledger and Evidence Intake pipeline. A parser success must never imply factual approval, PUBLIC_DISPLAY permission, catalog mutation or publication.
