# PAROL6 Publication Rights Binding

## Policy boundary

The PAROL6 evidence package currently authorizes only the narrowly reviewed
`PROCESS` operation for technical-data text and relevant context. That decision
is not permission for automated access, download, public display, redistribution,
derivatives, commercial use, or catalog publication.

The autonomous production pilot therefore does not allow a generic
`qualityGates.publication_rights.status = "passed"` value to override the
package's PROCESS-only scope.

## Separate publication review contract

When a candidate includes an `evidencePackage`, the pilot requires a separate
`publicationRightsReport` before the `publication_rights` gate can pass.
The report must bind all of the following:

- `reviewStatus: "verified"`
- `operation: "PUBLIC_DISPLAY"`
- exact package `sourceId`, `documentId`, and document `documentSha256`, also matching the candidate record's source ID and document hash
- non-empty `reviewedBy`, valid `reviewedAt` not later than the pilot timestamp,
  and a non-empty `evidenceLocator`
- an `APPROVED` `PUBLIC_DISPLAY` decision whose source, document, license ID,
  and license-evidence SHA-256 match the evidence package exactly

A missing report leaves the gate at `needs_verification`. A malformed,
future-dated, non-approved, or identity-mismatched report quarantines the gate.
The pilot still performs a dry run only; a passed gate is not a publication
action and does not mutate the catalog.

## Required regression coverage

`tests/parol6-publication-rights-binding.test.mjs` verifies:

1. PROCESS approval cannot satisfy PUBLIC_DISPLAY even when a generic quality
   gate says passed.
2. A separate exact-document review can satisfy only the publication-rights
   gate; other missing gates still prevent readiness.
3. Document hash mismatch and future-dated review quarantine the gate.
4. Source, document, candidate-record hash, license, evidence hash, and
   decision-status substitutions are rejected.

This report contract records the independently reviewed decision; it does not
manufacture rights or infer permissions from a license label.
