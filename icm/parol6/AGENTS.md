# PAROL6 ICM — routing index

This workspace is a sequential, file-driven workflow for the PAROL6 documentation pilot. It is an organizational layer only; Roboscopia Engines remain authoritative for execution and control.

| Task | Read |
|---|---|
| Understand the pilot and its safety boundaries | [CONTEXT.md](CONTEXT.md) |
| Research source identity and scope | [01_research/CONTEXT.md](01_research/CONTEXT.md) |
| Extract candidate facts from the exact PDF | [02_extraction/CONTEXT.md](02_extraction/CONTEXT.md) |
| Match candidates to evidence | [03_evidence/CONTEXT.md](03_evidence/CONTEXT.md) |
| Evaluate permitted processing/reuse | [04_rights/CONTEXT.md](04_rights/CONTEXT.md) |
| Prepare human review; never self-approve | [05_review/CONTEXT.md](05_review/CONTEXT.md) |
| Shared rules and status | [../_shared/ROBOSCOPIA_RULES.md](../_shared/ROBOSCOPIA_RULES.md), [METRICS.md](METRICS.md) |

**Entry rule:** read this file, then the current stage contract, then only its listed inputs. Do not load the whole repository.

**Pilot ID:** `parol6-pilot` is an internal pipeline identifier, not a canonical catalog model ID. PAROL6 is not currently a record in `data/robots.json`.

**Status:** scaffold created; cold walk-test and quantitative baseline pending. No catalog mutation, publication, or deployment is authorized by this workspace.
