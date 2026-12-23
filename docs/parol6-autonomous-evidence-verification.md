# PAROL6 autonomous evidence verification

The PAROL6 evidence pipeline performs read-only factual verification. It does not approve catalog changes or grant publication rights.

## Automatic resolution

A matching item is marked `autonomously_verified` only when both independent checks pass:

1. The original document bytes match the registered SHA-256, and the candidate's registered PDF page/line locator contains its field label, extracted value and evidence quote.
2. The extracted candidate covers the corresponding normalized Evidence Package claim, including its material numeric facts and qualifiers.

The review queue closes only these fully verified items. Any missing locator, identity mismatch, unsupported numeric fact, ambiguous value, unit conflict or incomplete package-claim coverage remains an exception.

## Safety boundaries

- Automatic evidence resolution is not automatic catalog approval.
- `catalogMutationAllowed` and `catalogMutated` remain false.
- Publication eligibility remains false at this stage.
- PROCESS, DOWNLOAD, AUTOMATED_ACCESS and PUBLIC_DISPLAY are separate rights.
- No source download, network request, OCR, provider activation, paid API or production deployment is initiated by this verifier.

## Local full-document run

Use the registered local PDF copy and the repository's existing runner:

```sh
node scripts/run-parol6-evidence-pipeline.mjs --pdf /path/to/483727036.pdf --output /tmp/parol6-report.json
```

The runner validates the PDF digest, extracts page text locally and emits the candidate-level verification and exception summary. Contextual qualifiers are checked against their separately registered PDF pages; detailed speed rows must match an exact registered label, page and row value. The CI parser benchmark uses synthetic fixtures; it must not be represented as a real PAROL6 document run.
