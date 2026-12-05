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

- 2026-12-05 — GitHub Actions workflow #471 passed on commit `7c6d7d39eff98b8091b145674aaf07c8bcea2dc9`; all 49 job steps completed successfully. The pipeline now reports located-candidate coverage separately from value-match coverage and labels non-matching/ambiguous items for review. This CI run still uses the repository's synthetic 402-page PAROL6 fixture; it is not evidence of a full extraction run against the original PDF.
- Original-PDF spot check (local Library copy, same SHA-256): `pdftotext -layout` successfully extracted printed pages 53–55, 72 and 215. The technical tables on pp.53–55 are selectable text. Page 72 explicitly distinguishes repeatability (0.1 mm) from microstep size and warns that real resolution under load is coarser. Page 215 states payload as 1 kg near the base and 0.5 kg at full reach, with the tool included.
- Review finding: the package's payload summary currently says “0.5 kg across full workspace” and uses page 215 as corroboration, while page 215 says “at full reach”. Preserve the source's wording and treat this as a qualifier/wording discrepancy for human review; do not silently normalize the two phrases as identical. Page 53's payload table does not itself include the “tool included” qualifier, which is supplied by page 215.
- These page checks are a manual source-text spot check only. They do not establish all 21 claims, do not run the JavaScript extraction/matching pipeline on the original PDF, and do not constitute factual approval. Human claim approval remains pending; publication and catalogue mutation remain prohibited.
