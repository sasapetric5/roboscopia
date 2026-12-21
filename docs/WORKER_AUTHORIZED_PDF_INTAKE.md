# Worker Authorized PDF Intake

## Purpose

This is the Worker-native consumer for the existing `authorized_pdf_intake` queue message. It connects the canonical source/document registry, rights decision engine, bounded acquisition, PDF.js text extraction, evidence candidate extraction, and the Roboscopia Durable Object intake ledger.

The flow is review-only. Extracted candidates are not verified facts and are never automatically approved, written to the canonical catalog, or published.

## Processing sequence

1. Validate the queue message using the shared authorized-PDF message contract.
2. Claim the exact PDF intake job in the Durable Object ledger. Claims use a monotonically increasing `claimVersion` and a lease.
3. Resolve the exact URL to one registered PDF document, source, and model. The resolver requires explicit source-level access/processing permission and document-scoped DOWNLOAD and PROCESS grants bound to a registered SHA-256.
4. Download over HTTPS from the registered delivery host only. Redirects are manual, same-host only, and limited to three hops.
5. Enforce a 20-second acquisition timeout, a 4 MiB streamed byte limit, PDF signature and content-type checks.
6. Compute SHA-256 over the acquired bytes and require an exact match with the document-scoped rights evidence.
7. Re-evaluate PROCESS permission against the acquired SHA-256 before parsing.
8. Extract page-preserving text with the bounded PDF.js adapter (maximum 10 pages and 1,000,000 extracted characters).
9. Generate evidence candidates with page/line locators, exact quotes, source/document/model identity, and `extracted_unverified` review status.
10. Split extracted page text into deterministic batches of at most two pages and 12,000 characters. Persist every batch in the private per-job Durable Object ledger before completing the intake job.
11. Persist the bounded evidence report in the Durable Object before writing the terminal job summary. The report is immutable for the job/document identity; retries may reuse an identical report, but a changed report conflicts.
12. Commit the terminal result only while the claim version and lease are current. A stale worker cannot commit after lease expiry or a newer claim.

## Resource limits

| Limit | Value |
| --- | ---: |
| Acquisition timeout | 20 seconds |
| Download size | 4 MiB |
| Redirects | 3, same host only |
| PDF pages | 10 |
| Extracted text | 1,000,000 characters |
| Evidence candidates per report | 100 |
| Serialized report | 48 KiB |
| Intelligence batch size | 12,000 characters |
| Pages per intelligence batch | 2 |
| Intelligence batches per document | 5 |

Empty extraction, candidate-count overflow, or report-size overflow is held with an explicit reason code. Candidates are never silently truncated.

## Durable ledger

- `/job/pdf-intake-enqueue`: create the immutable job identity.
- `/job/pdf-intake-claim`: acquire or renew execution through a versioned lease.
- `/job/pdf-intake-report`: persist the bounded evidence report under the active claim.
- `/job/pdf-intake-result`: commit the compact terminal summary under the active, unexpired claim.
- `/job/pdf-intake-get`: retrieve the job state and persisted evidence report.
- `/job/pdf-intelligence-batch`: persist one immutable page-text batch under the active claim.
- `/job/pdf-intelligence-batches-get`: retrieve the persisted batches for resumable downstream processing.

A retry after report persistence but before terminal commit can safely submit the same stable report under a newer claim. The ledger compares the source/document/model, final URL, SHA-256, page count, candidates, and policy fields, while excluding per-attempt timestamps and claim version.

## Safety boundaries

- DOWNLOAD and PROCESS are separate explicit permissions. A license label or source URL alone is not authorization.
- PROCESS is rechecked after acquisition using the actual document SHA-256.
- PUBLIC_DISPLAY is not inferred from DOWNLOAD or PROCESS.
- Candidate extraction is not factual verification.
- No automatic approval, catalog mutation, public display, or publication occurs.
- Extracted page text is stored only in the private per-job Durable Object ledger, with a 12,000-character batch limit. It is not public catalog content.
- The Worker consumer does not activate model-provider APIs or spend quota.
- Existing registry records without explicit DOWNLOAD and PROCESS evidence remain held. Synthetic grants exist only in tests and do not alter the production source registry.
- This change does not enable global network automation, automatic PDF download, production Worker deployment, R2, or provider credentials.

## Verification

The focused Worker compatibility workflow runs:
- PDF.js adapter unit tests;
- bounded acquisition, SHA-256, rights-gate, and candidate extraction tests;
- an integration test that creates a real `RoboscopiaSpiderLedgerDO` instance with in-memory test storage, enqueues a synthetic job, processes the queue message, and reads back the persisted report and terminal result;
- the separate local Workerd PDF.js parser probe against a generated synthetic PDF.

The queue integration test uses a synthetic parser adapter to isolate queue/ledger orchestration. The Workerd probe separately verifies the actual PDF.js package in the Worker runtime.
