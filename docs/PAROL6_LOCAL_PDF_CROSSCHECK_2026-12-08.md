# PAROL6 original PDF — 21-candidate cross-check

Date: 2026-12-08

## Execution status

**Local PDF identity and locator-page cross-check completed. The repository's `scripts/run-parol6-evidence-pipeline.mjs` has not yet been confirmed as executed against this local PDF.**

The local original PDF was independently hashed and extracted page-by-page with Poppler `pdftotext`. Candidate and matching-queue rows below were taken from the successful GitHub Actions Phase 1 artifact for commit `e7ff7753764ffdb5ff78baaa61cef649fe329674` (run [#870](https://github.com/sasapetric5/roboscopia/actions/runs/48151378361)). Therefore this is a cross-check of the local source document against the repository's existing CI matching results, not a claim that the local runner completed.

## Source identity

- Document: PAROL6 Robot Manual, SR-1002, revision 2026.A
- Published: 2026-11-03
- PDF pages: 402
- Bytes: 13,776,175
- SHA-256: `e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f`
- Registered hash: exact match
- Locally extracted locator pages: 53, 54, 55, 72, 215

## Summary

| Measure | Result |
|---|---:|
| Candidates | 21 |
| Unique candidate IDs | 21 |
| Unique linked claim IDs | 21 |
| Missing / unresolved locator pages | 0 |
| `value_match_unverified` | 14 |
| `non_scalar_review` | 7 |
| Open matching-review items | 21 |
| Approved / published candidates | 0 |

Every candidate has one unique candidate ID and one unique claim link in the existing CI matching queue. All referenced PDF pages contain selectable text. This checks locator presence, not the semantic truth of every extracted specification.

## Candidate results

| # | Field | Matching result | Claim ID | Locator |
|---:|---|---|---|---|
| 1 | Degrees of freedom | `value_match_unverified` | `1f65db1b19c1d17941e1401b` | PDF p.53, Technical data > Specifications |
| 2 | Reach | `non_scalar_review` | `208bd4fcb3dd2b996b1f5f76` | PDF p.53, Technical data > Specifications |
| 3 | Payload | `non_scalar_review` | `876527170dfb4a67a50ce8e5` | PDF p.53; p.215 Payload |
| 4 | Repeatability | `non_scalar_review` | `43505c855704fddf565be661` | PDF p.53; p.72 Drives, ratios and resolution |
| 5 | Weight | `value_match_unverified` | `438f21ab6a185c78aca7c652` | PDF p.53, Specifications |
| 6 | Material | `value_match_unverified` | `357b53f4ed4babc6724b06dc` | PDF p.53, Specifications |
| 7 | Motors | `value_match_unverified` | `8e4e8b69e4ef6483ba35678d` | PDF p.53, Specifications |
| 8 | Gearing | `value_match_unverified` | `b9d0b265aa0fc3986950d542` | PDF p.53, Specifications |
| 9 | Position reference | `value_match_unverified` | `e43e265e49b5c26c5eaf1ee5` | PDF p.53, Specifications |
| 10 | Brakes | `value_match_unverified` | `f23fdc39b9155c7c51ecc058` | PDF p.53, Specifications |
| 11 | Power supply | `value_match_unverified` | `1c512316c4858bf8a50cf84c` | PDF p.53, Specifications |
| 12 | Power consumption | `non_scalar_review` | `631ae108bd4a0a12eb5c7b99` | PDF p.53, Specifications |
| 13 | Controller | `value_match_unverified` | `1f71320518aadd334c613568` | PDF p.53, Specifications |
| 14 | PC connection | `value_match_unverified` | `52bbf94e3d1a9555b43f1c95` | PDF p.53, Specifications |
| 15 | Inputs and outputs | `value_match_unverified` | `bb392d053153641f29aa5612` | PDF p.53, Specifications |
| 16 | Buses | `value_match_unverified` | `b634ea4b4dedb881adb78bf7` | PDF p.53, Specifications |
| 17 | Tool connections | `value_match_unverified` | `c5ce9a35013063f4a2c4451e` | PDF p.53, Specifications |
| 18 | Mounting | `value_match_unverified` | `66813283d792e6b81a5750f5` | PDF p.54, Technical data > Mounting |
| 19 | Operating temperature | `non_scalar_review` | `f9e599b40da340175e3ffc99` | PDF p.54, Technical data > Operating temperature |
| 20 | Joint ranges | `non_scalar_review` | `00be5d393cce651078898c7e` | PDF p.54, Technical data > Joint ranges |
| 21 | Speed limits | `non_scalar_review` | `3f763a93869b869f6b4d9dc3` | PDF pp.54–55, Technical data > Speeds |

## Interpretation

- The 14 `value_match_unverified` rows have matching normalized values, but remain unverified and open. A value match is not a factual approval.
- The 7 `non_scalar_review` rows contain qualified, compound, approximate or range-like values. The matcher deliberately routes them for semantic review rather than forcing scalar equality.
- No missing locator was detected in the local PDF page check.
- No `mismatch` or `contradicted` result was reported for these 21 candidate rows.
- All 21 remain open in the review queue.

## Safety and execution boundary

- Catalog mutation: **false**
- Automatic approval: **false**
- Automatic publication: **false**
- Human review remains required.
- The PDF was not copied to the public repository.
- The dedicated exact-hash workflow is present in `main`; its execution result must be checked separately before claiming that the existing local runner has completed.

## Next step

Confirm a successful run of the exact-hash workflow and inspect its uploaded `parol6-local-evidence-report.json`. Only after that should any reusable archive module code be ported into `main`, with compatibility tests and the current evidence and rights gates preserved.

## Final exact-runner result — workflow #6

The dedicated exact-hash workflow subsequently executed the existing `scripts/run-parol6-evidence-pipeline.mjs` successfully against the official PDF downloaded to ephemeral runner storage:
- Successful workflow: [PAROL6 Local PDF Evidence Pilot #6](https://github.com/sasapetric5/roboscopia/actions/runs/48154727547).
- Commit: `00ada1f7018b61d15da94275ecf98f2b6d8feb6c`.
- The downloaded PDF was 402 pages and its SHA-256 exactly matched the registered package hash.
- The runner extracted 41 technical candidates. It generated 22 normalized matching claims from the 21 package claims because the compound Speed limits claim is split into joint and tool speed comparisons.
- All 21 package claims have locator coverage; 0 are uncovered.
- All 41 candidates now carry the canonical manufacturer ID (`source-robotics`) and the registered Evidence Package document ID. The matching engine reports 0 `model_identity_unverified` results.
- All 41 comparisons are `non_scalar_review`, and all 41 remain open in the review queue. This is intentional: the extracted values are compound/qualified text, not safe scalar values for automatic factual approval.
- No value, unit, model or configuration mismatches; no missing-evidence matches; no automatic approval, publication or catalog mutation.
- The source PDF was deleted from ephemeral runner storage before artifact upload. The artifact contains the JSON report only and expires 2027-01-07.

### Out-of-scope extraction noise

Eight of the 41 extracted candidates are outside the Evidence Package's registered locator pages (53, 54, 55, 72 and 215):
- PDF p.47: `reach = Python API` (false positive).
- PDF p.118: four `joint_ranges` candidates are HTD3 belt lengths, not joint angular ranges.
- PDF p.140: `power_supply` candidate is a bill-of-materials link row.
- PDF p.185: `motors` candidate is a terminal-block description.
- PDF p.230: `mass` candidate is camera mass/payload context, not robot mass.

These eight rows are not evidence for the 21 registered claims and should be excluded by a future package-locator-scope filter. The 33 remaining candidates are within the package's registered page scope. This is an extraction-quality issue, not a missing-claim issue: the pipeline has full 21/21 claim coverage.

### Corrective implementation

The local runner now passes `documentId` from the Evidence Package and `manufacturerId` from the canonical PAROL6 catalog record into `extractEvidenceCandidates()`. It fails closed if the canonical model identity is missing. This resolves the previous model-identity warnings without weakening the matching engine.

**Final status:** local runner execution and its identity/coverage validation succeeded. The pilot remains review-required and read-only. No catalog record was approved or changed.

## Final locator-scope refinement — successful workflow #9

A further quality refinement was added to the existing local runner: it now derives the allowed PDF page set directly from the registered Evidence Package claim locators and excludes extraction candidates outside that set before matching. Candidates without a numeric page locator cause a fail-closed error.

Successful execution: [PAROL6 Local PDF Evidence Pilot #9](https://github.com/sasapetric5/roboscopia/actions/runs/48155679271), commit `f3803daed52d4d7d9c8546c31615c238dc235088`.

Final results:
- Raw candidates detected: 41.
- Retained candidates within registered locator scope: 33.
- Out-of-scope candidates excluded: 8.
- Registered package claims covered: 21/21.
- Uncovered claims: 0.
- Retained candidate pages: 53, 54 and 55 (all are within the Evidence Package's declared page set 53, 54, 55, 72 and 215).
- Matching results: 33 `non_scalar_review`; all 33 remain open.
- Model identity unverified: 0.
- Catalog mutation, automatic approval and automatic publication: all false.

The eight exclusions are retained in `extractionDiagnostics.excludedOutOfScopeCandidates` in the report artifact for auditability. They are not silently discarded. This refinement reduces unrelated table noise while preserving complete claim coverage.
