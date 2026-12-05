# 05 Review — prepare a human decision, never replace it

## Inputs
- Passing research manifest from `01_research/output/`.
- Passing extraction report from `02_extraction/output/`.
- Passing evidence matching report from `03_evidence/output/`.
- Passing scoped rights decision from `04_rights/output/`.
- Existing matching review queue and source verification rules, invoked through their CLI/API. Read implementation source only to resolve a specific discrepancy.

## Process
1. Present every candidate with exact claim, value, unit, qualifier, model/revision applicability, source, quote, and locator.
2. Highlight conflicts, low-confidence extraction, missing locators, and safety-relevant caveats.
3. Keep manufacturer-declared claims distinct from independent tests.
4. Route unresolved items to a human reviewer. The agent may recommend a disposition but cannot submit a human decision.
5. Do not add PAROL6 to the canonical catalogue during this pilot.

## Output
A human-readable review packet under `icm/parol6/runs/<run-id>/05_review/` and a status summary. Any human decision must be recorded only through the existing review mechanism with its required reviewer identity and timestamp.

## Check
PASS means the packet is complete and ready for a human, not that the claims are approved. The stage remains pending until an authorized human decision is recorded. No self-approval or publication.

## Context budget
Load the concise queue and only the claims under review. Do not read every parser, registry, or matching implementation file by default.
