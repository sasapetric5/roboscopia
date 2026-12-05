# ICM pilot metrics and acceptance gate

## What to measure
For each cold run, record:
- Walk-test tasks completed / attempted.
- Missing or incorrect file routes.
- Unsupported claims, identity/hash/locator mismatches, and rights-scope errors.
- Stage check outcomes and false PASS count (target: zero).
- Context size per stage: exact input files, UTF-8 bytes, and tokenizer token count when the runtime exposes a tokenizer. If unavailable, record a clearly labelled estimate; do not call it an exact token count.
- Wall-clock duration and tool/model usage when exposed by the runtime.
- Rework/retry count and reason.

## Baseline status
No quantitative baseline has yet been measured. The repository already contains a PAROL6 document package, a pilot report, a rights adapter, extraction/matching pipeline, and tests. This ICM scaffold is new. Do not reuse historical pipeline test counts as ICM walk-test results.

## Cold walk-test protocol
1. Start a fresh agent session with no conversational history or memory.
2. Give it only `AGENTS.md` and one task from the checklist in `WALK_TEST.md`.
3. Let it follow links and read only the routed contracts and listed inputs.
4. Require citations/paths for each answer and record every file read.
5. Compare output with the canonical package, source registry, existing pilot report, and stage contracts.
6. Repeat each task at least three times or with three independent runs before claiming reliability.

## Acceptance gate before category-wide rollout
- 100% of routing and identity/hash checks pass.
- Zero false PASS outcomes on evidence, rights, or review gates.
- At least 95% task completion across repeated cold runs, with all errors counted.
- Every stage stays below 8,000 measured tokens, or the contract is split.
- No unauthorized catalog mutation, rights expansion, publication, or deployment.
- Human reviewer confirms the review packet is usable.

If a gate fails, revise the ICM structure and repeat the pilot. A successful document extraction alone is not a successful ICM pilot.

## Automated validation record

- 2026-12-05 — GitHub Actions workflow #468 passed on commit `94ed02027705706851755e68d702fb445dda2cd2`.
- Full repository suite: 385 tests; 384 passed, 0 failed, 1 skipped.
- ICM-specific checks confirmed the five ordered contracts, local Markdown links, canonical PAROL6 package/source references, no invented catalogue record, and PROCESS rights preflight before `pdftotext`.
- This is structural and regression validation only. It is **not** a cold-agent walk-test, does not measure real model-token consumption, and does not prove the local 402-page PDF extraction was executed in CI.
- The fresh-session walk-test remains **NOT RUN** and is still a hard gate before wider ICM rollout.
- PAROL6 PDF byte-level check: the Library copy `483727036.pdf` is 13,776,175 bytes and 402 pages; SHA-256 `e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f` exactly matches the canonical Evidence Package. `pdfinfo` and `pdftotext` successfully read the PDF; pages 53–55 were inspected for selectable technical tables. This verifies the local source artifact, **not** the full 21-claim extraction/matching pipeline or factual approval.
