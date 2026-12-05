# Accounts Module — canonical catalog integration contract

## Current repository layout

The Accounts package was authored against one-file-per-model paths such as
`data/robots/models/spot.json`. The canonical Roboscopia repository does not use
that layout:

- Robot records and the shared Source Registry live in `data/robots.json`.
- CNC records live in `data/cnc.json`.
- The CNC catalog points to the shared Source Registry in `data/robots.json`.
- `data/automated-evidence-packages.json` currently contains an empty `packages` array.
- A human decision file is not yet present in the canonical repository.

The Accounts UI/API must not invent per-model files or treat a manufacturer URL
as evidence. It must resolve a model by its stable `record.id` inside the
correct canonical catalog.

## Evidence gate

`adapters/accounts-evidence-gate.mjs` is the read-only bridge for the
Accounts verification route. It accepts:

1. The selected model record from `robots.json` or `cnc.json`.
2. The canonical Source Registry (`robots.json.sources`).
3. The canonical evidence package collection.
4. Explicit human verification decisions.

For every specification it checks the exact model/configuration claim ID,
registered source ID and URL, source authority and review status, explicit
processing rights and reviewer basis, document SHA-256/revision/capture date,
exact extracted value and unit, quote, PDF/HTML locator, parser identity, and
a positive human decision tied to the same claim/source/locator.

The adapter returns a decision only. It never mutates the catalog and always
reports `catalogMutationAllowed: false`. The Accounts API must create a GitHub
pull request for any status change; it must never write directly to `main`.

## Status semantics

- `unverified`: no claim about evidence sufficiency.
- `sourced`: a source is linked; exact claim verification is not implied.
- `disputed`: a reviewer has recorded a conflict and reason.
- `verified`: allowed only when every specification passes the evidence gate
  and a human decision records `supported`.

Role permissions (reviewer/editor/admin) do not override the evidence gate.
An administrator may request a verification status change, but cannot bypass
source, rights, evidence, configuration, or human-review requirements.

## Integration sequence

1. Adapt Accounts content browsing to the canonical catalog files and model IDs.
2. Route final verification through `evaluateAccountVerification`.
3. Add API tests for robot and CNC catalog records, including configuration mismatch.
4. Add D1/Pages integration tests and Cloudflare Access enforcement for staff.
5. Only after review and explicit approval, configure D1 bindings/secrets and
   deploy. No database, secrets, Cloudflare resources, or production settings
   are created by this integration contract.

## Current readiness

The adapter and its focused tests are staged in the current PR. The Accounts
package itself is not yet installed as Pages Functions, D1 is not provisioned,
and no user-account endpoint is active. Because the canonical evidence package
collection is empty, current catalog claims remain ineligible for
`verified`; this is the expected fail-closed result.
