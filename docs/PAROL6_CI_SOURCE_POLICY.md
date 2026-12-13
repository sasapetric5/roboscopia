# PAROL6 source handling in GitHub Actions

## CI boundary

GitHub-hosted CI does not fetch, download, or read the original PAROL6 PDF. The registered Evidence Package grants scoped `PROCESS` permission for technical-data text and relevant context; that scope is not an automated-download permission.

The Data Quality workflow therefore writes explicit `NOT_RUN_SOURCE_NOT_PROVIDED_TO_CI` status reports and runs the parser benchmark only against a synthetic fixture. Curated Evidence Package candidates are identified separately from fresh PDF extraction. A successful CI run must not be described as fresh extraction or locator reproduction from the original PDF.

## Local processing

The existing local PAROL6 runner remains available for a lawfully held local copy. It checks the registered SHA-256 and uses the existing scoped processing gate. The original PDF must remain outside the public repository and Pages output.

## Publication and review

Status reports are read-only. They do not verify factual claims, approve candidates, mutate the catalog, or publish material. Routine claim-by-claim owner review is not requested; owner action is limited to legally cleared quarantine exceptions under the publication and media-rights gates.
