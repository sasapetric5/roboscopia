# 04 Rights — decide what operation is permitted

## Inputs
- Passing research manifest from `01_research/output/`.
- Passing evidence matching report from `03_evidence/output/` for the same run ID.
- Canonical source entry `src-0020` in `data/robots.json`; read only this selected object.
- Document-level rights section in `data/evidence-packages/source-robotics-parol6-release1-2026-a.json`.
- Execute `scripts/evidence-package-rights-adapter.mjs`; inspect its implementation only if the decision is unexpected.

## Process
1. Evaluate the exact intended operation; the current extraction pilot requests `PROCESS`.
2. Preserve separate scopes: technical text/context, images, code examples, robot-description assets, and third-party content.
3. Check the license notice and attribution/ShareAlike conditions against the evidence recorded in the package and source registry.
4. Treat missing or contradictory rights evidence as blocked; do not infer permission from the manufacturer's domain.
5. Do not broaden processing permission into automated fetching, redistribution, display, or commercial reuse.

## Output
Run-scoped rights decision with operation, asset scope, evidence locator/hash, decision codes, and unresolved restrictions under `icm/parol6/runs/<run-id>/04_rights/`.

## Check
PASS only for the requested operation and explicitly covered asset scope. A PROCESS approval does not authorize other operations. Rights pass does not verify factual claims.

## Context budget
Load only the selected source rights object, package rights section, and compact evidence report; never the full registry or all extracted claims.
