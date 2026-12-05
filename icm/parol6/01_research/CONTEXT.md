# 01 Research — identify the exact source and document

## Inputs
- Canonical Source Registry: `data/robots.json`, but load only `sources[id == "src-0020"]`; do not put the full 73 KB catalogue file into model context. If shell access exists, use a JSON selector and print only that object.
- `data/evidence-packages/source-robotics-parol6-release1-2026-a.json` — read `document` and `rights` fields only at this stage.
- `docs/PAROL6_DOCUMENTATION_PILOT_REPORT.md` — read only the document identity and rights sections, not the full report unless resolving a conflict.

## Process
1. Resolve manufacturer, exact model/release, document number, revision, published date, source URL, and applicability.
2. Compare the document's SHA-256 with the registered package before using any local copy.
3. Confirm the source entry and its review status in the canonical registry.
4. Record the difference between source review, document identity, claim verification, and independent testing.
5. Do not treat a URL being official as evidence for any individual specification.

## Output
A run-scoped research manifest under `icm/parol6/runs/<run-id>/01_research/` containing exact source/document identity, hash, applicability, source-review fields, unresolved questions, and references to canonical files. Do not copy source contents or model specifications into a competing registry.

## Check
PASS only if source ID, canonical URL, model/release applicability, document revision, and SHA-256 are consistent across the package and registry. Otherwise stop and report each mismatch. Never download automatically in this pilot.

## Context budget
Load this contract, the selected source object, and only the named package/report sections. Do not load all of `data/robots.json`.
