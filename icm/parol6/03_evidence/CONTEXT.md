# 03 Evidence — match each claim to the exact source passage

## Inputs
- Passing research manifest from `01_research/output/` and extraction report from `02_extraction/output/`, same run ID.
- Canonical package `data/evidence-packages/source-robotics-parol6-release1-2026-a.json`; read only the claim and document identity fields needed for matching.
- Canonical registry `data/robots.json`; read only source `src-0020` if the engine reports a registry issue.
- Execute `scripts/parol6-evidence-pipeline.mjs` and its existing matching/review-queue engines. Do not load implementation source unless debugging.

## Process
1. Run the existing PAROL6 evidence pipeline; do not create parallel matching rules.
2. Match on exact document hash, source ID, model identity, claim field, value/unit, and page/section locator.
3. Retain qualifiers and multiple locators (e.g. payload specification plus explanatory page).
4. Report unmatched, ambiguous, conflicting, and out-of-scope candidates separately.
5. Do not convert a match into a human approval or a catalogue update.

## Output
Run-scoped evidence matching report and review-queue reference under `icm/parol6/runs/<run-id>/03_evidence/`.

## Check
PASS only when every reported match is traceable to the exact document hash and an allowed locator, and all unmatched/ambiguous items are visible. A source match alone does not prove independent accuracy.

## Context budget
Inspect the concise matching summary first. Open individual candidate evidence only for exceptions, conflicts, or human-review preparation.
