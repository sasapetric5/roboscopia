# PAROL6 source access preflight

## Why this gate exists

The canonical PAROL6 Source Registry currently records
`automatedAccessPermitted: false`. The Evidence Package separately approves
only the `PROCESS` operation for technical-data text and relevant context.
Neither approval authorizes GitHub Actions to fetch the original PDF.

The previous local-pilot workflow downloaded the PDF from its public URL before
running the local pipeline. That behavior crossed the automated-access boundary
and is removed.

## Current workflow behavior

.github/workflows/parol6-local-pilot.yml now runs a permission preflight only.
It evaluates both `AUTOMATED_ACCESS` and `DOWNLOAD` through the Rights Decision
Engine and writes a status artifact. It does not call the source URL, download
the PDF, or claim that fresh extraction or locator reproduction occurred.

For the current PAROL6 package, the expected result is
`BLOCKED_AUTOMATED_ACCESS_OR_DOWNLOAD_NOT_APPROVED`. A successful workflow
means the policy check ran successfully; it does not mean access or download
was authorized.

## Local user-supplied copy

The local runner remains available for a lawfully held local copy. It checks the
exact registered SHA-256 and the scoped `PROCESS` permission. The user's local
copy is not uploaded to GitHub Actions or the repository. Any future automated
source retrieval requires a separate, explicit, reviewed permission decision
for both automated access and download, bound to the exact source and document.
