# PAROL6 ICM — pipeline contract

## Purpose
Coordinate one repeatable PAROL6 documentation run using ICM's sequence, shelves, and small routing files. This workspace is not a second database and does not replace the existing Research, Extraction, Evidence Matching, Rights, or Review Engines.

## Sequence
`01_research (PROCESS preflight) → 02_extraction → 03_evidence → 04_rights (downstream-use scope) → 05_review`

Each stage reads its own contract and the exact inputs named there. A stage writes a run artifact only to its designated output location; downstream stages consume that artifact by explicit path and run ID.

## Canonical homes — do not duplicate
- Model catalogue and Source Registry: `data/robots.json`
- PAROL6 document package: `data/evidence-packages/source-robotics-parol6-release1-2026-a.json`
- Document registry: `data/evidence-document-registry.json`
- Existing PAROL6 extraction/matching orchestration: `scripts/parol6-evidence-pipeline.mjs`, `scripts/run-parol6-evidence-pipeline.mjs`
- Existing technical extraction engine: `scripts/technical-evidence-extraction-engine.mjs`
- Existing matching and review queue: `scripts/evidence-matching-review-engine.mjs`, `scripts/evidence-matching-review-queue.mjs`
- Existing rights decision adapter: `scripts/evidence-package-rights-adapter.mjs`
- Existing pilot report: `docs/PAROL6_DOCUMENTATION_PILOT_REPORT.md`

## State and hand-offs
The source package and report are historical inputs, not proof that every extracted claim has been factually verified. A run is complete only when all five stage checks have explicit results. Any `fail`, missing artifact, hash mismatch, unresolved rights scope, or identity conflict stops the sequence.

## Non-negotiable controls
- Source authority is not the same as claim verification.
- Rights permission is operation- and asset-scope-specific. `PROCESS` does not imply `REDISTRIBUTE`, `DISPLAY`, or `AUTOMATED_ACCESS`.
- Extracted values remain candidates until exact evidence matching and human review.
- Preserve qualifiers, configuration/revision applicability, units, printed page locators, and conflicting evidence.
- No autonomous human-review decision, catalog mutation, public publication, account action, paid service activation, secret creation, or deployment.
- The original PDF remains outside the public repository.

## Completion definition
A reproducible run report with document hash, source identity, extraction diagnostics, evidence coverage, rights decision, review queue, per-stage checks, and measured resource usage. Final publication remains blocked until the existing publication controls independently pass.
