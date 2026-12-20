# Source Access Registry

The Worker-native discovery executor must not infer automated access permission from a public URL, a source's presence in the evidence-document registry, an open-licence label, or robots.txt.

## Registry separation

- `data/evidence-document-registry.json` identifies known documents and their technical/evidence context.
- `data/source-access-registry.json` is the separate, explicit source-level authorization ledger for automated network access.
- `schemas/source-access-registry.schema.json` defines the grant contract.
- `adapters/source-access-registry.mjs` resolves one exact document record to one exact source-level grant.

A grant binds the document registry ID, canonical source ID, exact HTTPS source URL, official host, primary-source authority, verified review state, explicit automated-access permission, reviewer, review date and documented basis.

## Current production state

The registry intentionally contains no grants. Both global flags are false:

- `networkAutomation: false`
- `scraping: false`

All current sources therefore remain blocked from automated discovery. This is not a defect or a temporary test override. Existing records include sources with unresolved rights and at least one source whose notes explicitly identify restrictions on automated scraping.

## Safety boundary

- No grant is inferred or created by code.
- No URL, robots.txt response, or licence label is treated as sufficient permission.
- Exact record mismatches and duplicate matches fail closed.
- A source grant does not grant document DOWNLOAD, PROCESS, PUBLIC_DISPLAY or redistribution rights.
- The resolver is read-only and does not change either registry.
- Tests use synthetic grants only; they do not authorize real sources.

The next integration step is to connect this resolver to the Worker queue and bounded discovery executor. That integration must preserve the disabled global policy until separately reviewed grants and owner approval exist.
