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

- 2026-12-05 — Full original-PDF text extraction executed locally with `pdftotext -layout -enc UTF-8` against the exact SHA-256-matched 13,776,175-byte PDF. Output: 402 pages, 14,955 lines, 60,923 words, 480,895 bytes. Command completed successfully; this is a real full-document text extraction, not the JavaScript candidate extraction/matching pipeline.
- Manual source comparison against the 21 package entries: the listed technical fields are present in the extracted manual text, with important wording/qualification differences retained for review. Confirmed source sections include specifications and joint/speed tables on printed pp.53–55, resolution caveat on p.72, and payload explanation on p.215.
- Confirmed qualification details: reach is 408 mm to flange and 434 mm to the standard pneumatic gripper TCP, measured from joint 1 axis; payload table says 1 kg near base and 0.5 kg across full workspace, while p.215 says 0.5 kg at full reach with tool included; operating temperature is room temperature with printed-part/motor-temperature limitation; J6 is 360° in software and mechanically unlimited, with further constraints referenced; speeds differ between Python API and Commander.
- Manual comparison is a source-presence/wording audit only. It does not establish automated candidate-to-claim matching, numerical equivalence, all qualifiers, independent verification, or human approval. The package remains `extracted_unverified_candidates`, factual verification `not_performed`, human claim approval `pending`.

- 2026-12-05 — Code-path audit of the real runner and matcher:
  - `run-local` path is implemented and correctly fails closed on PDF SHA-256 mismatch and PROCESS rights preflight; it invokes local `pdftotext`, then `extractEvidenceCandidates`, then the real read-only matching/review-queue bridge.
  - The existing PAROL6 test fixture is synthetic page text with the registered PDF hash; it is not the original PDF. Workflow #473 therefore proves CI/test success, not execution of the original-document pipeline.
  - The bridge currently normalizes all package claims with an empty unit (`unit: ""`). Composite claims remain descriptive strings; speed limits are duplicated into joint/tool speed claims without splitting their underlying values. These are deliberately review-only today, but they cannot provide reliable atomic numeric/unit comparison.
  - Coverage currently proves same field/model/source/hash and an allowed page locator, but does not prove that the candidate quote semantically covers the specific package claim. A same-field candidate on an allowed page may satisfy `candidateLocated` despite a value/qualifier mismatch. This is insufficient as a quality gate for actual process acceptance.
  - Next required engineering work: atomize compound specifications without losing source wording; parse units/qualifiers into structured comparison inputs; strengthen claim-level coverage to require exact claim/candidate linkage and page/quote consistency; retain ambiguous and contradictory candidates for review. Add negative tests for same-field/wrong-value/wrong-qualifier candidates and speed-table row confusion.
  - Environment limitation during this audit: GitHub source files were readable and the local original PDF/hash was verified, but this runtime could not resolve github.com for cloning the branch. Therefore the repository's Node runner has not yet been executed here against the original PDF. No actual matching totals are claimed.


- 2026-12-05 — Initial PAROL6 atomic-claim map added on the pilot branch:
  - New `scripts/parol6-claim-atomizer.mjs` explicitly maps all 21 curated package claims to separately reviewable atoms. Each atom retains its parent claim index/field/value, original locator, value, unit, and a human-readable qualifier.
  - Reach endpoints, payload conditions, joint ranges, and Python API versus Commander speeds are separated rather than combined. The payload wording difference between “across full workspace” and “at full reach” is retained as a review flag.
  - The read-only pipeline report now includes the atomization output. Atomization does not claim factual verification, human approval, publication eligibility, or catalog mutation.
  - New tests cover all 21 parent claims, provenance retention, reach/payload qualifiers, distinct software speed modes, and invalid package rejection.
  - Commits: `ecfb8e0` (atomizer), `0dcdd35` (tests), `b5aac58` (pipeline report integration).
  - Workflow #477 for `b5aac58` was pending at the time of this record. The mapping is curated from the existing unverified Evidence Package; it is not yet independently validated against every original-PDF quote/page, and it is not a factual approval.
