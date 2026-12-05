# 02 Extraction — create traceable candidates

## Inputs
- Passing research manifest from `01_research/output/` for the same run ID.
- The exact locally held PDF identified by the package hash; it is not committed to GitHub and must not be loaded wholesale into model context.
- `data/evidence-packages/source-robotics-parol6-release1-2026-a.json` — read document identity and extraction claim definitions as required.
- Execute `scripts/run-parol6-evidence-pipeline.mjs`; the extraction implementation is an executable dependency, not a file to paste into context. Read its source only when debugging.

## Process
1. Verify the local PDF SHA-256 before extraction; reject any mismatch.
2. Use the existing extraction engine. Do not invent a new parser in this ICM layer.
3. Preserve exact values, units, qualifiers, configuration, revision, printed PDF page, and section.
4. Separate similar but non-equivalent concepts (e.g. repeatability vs microstep size; API vs Commander speed; payload near base vs full reach).
5. Mark all machine-extracted values as candidates, regardless of parser confidence.

## Output
Run-scoped extraction report under `icm/parol6/runs/<run-id>/02_extraction/`, including hash, parser/version, candidate count, candidate values, and locators.

## Check
PASS only if the document hash and source identity match the research manifest, the PDF is readable, every candidate has a valid locator, and no qualifier is silently dropped. Extraction success is not factual verification.

## Context budget
Do not paste PDF text or parser source into context. Execute the existing CLI and inspect only its concise summary plus relevant candidate excerpts.
