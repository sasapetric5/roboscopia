# PAROL6 original-PDF reproducibility

The licensed original manual is intentionally not committed to this public repository. CI emits `parol6-pdf-reproducibility.json` with `NOT_RUN_SOURCE_NOT_IN_REPOSITORY`; it does not claim to re-extract the PDF.

Run locally with Node.js 22, Poppler `pdftotext`, and the original file:

```sh
node scripts/parol6-pdf-reproducibility.mjs --pdf "/path/to/483727036.pdf" --output "artifacts/parol6-pdf-reproducibility.json"
```

The command checks PDF signature, exact registered SHA-256, page count, and selectable text; invokes the existing extraction engine; then compares field families and registered page locators for all 21 package claims. A different file is rejected.

A successful locator result proves only that candidates were reproduced at the expected field/page locations. It does not compare full values, prove factual correctness, establish configuration applicability, approve claims, or authorize publication. The process is read-only and does not mutate catalog data. Never commit the original PDF or upload it as a CI artifact.
