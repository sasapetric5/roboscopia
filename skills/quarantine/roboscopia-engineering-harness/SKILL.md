---
name: roboscopia-engineering-harness
description: Roboscopia's combined engineering workflow for planning, implementation, verification, review, and persistent technical knowledge maintenance.
status: quarantined
activation: disabled
---

# Roboscopia Engineering Harness

This is a procedural skill only. It grants no tools, permissions, network access, credentials, approval authority, or write access. It remains quarantined until a separate reviewed activation change and runtime tests exist.

## Mission

Deliver the smallest complete, verifiable improvement to Roboscopia while preserving the canonical evidence, rights, publication, catalog, and infrastructure boundaries.

## 1. Plan and architect before coding

Adapted from pstack's poteto-mode and architect workflows.

1. Restate the user-visible outcome and identify the smallest complete unit.
2. Inspect the current implementation, repository instructions, callers, schemas, tests, and existing adapters before proposing new abstractions.
3. State the data shape and state transitions before implementing branching or stateful logic.
4. Prefer existing Roboscopia modules and contracts over a parallel framework.
5. For a cross-module change, map every producer, consumer, trust boundary, and failure state.
6. If two or more attempted fixes share an untested assumption, test that assumption directly before another patch.
7. Keep the change narrow. Do not add packages, services, frameworks, Workers, storage, or paid APIs without explicit approval.

## 2. Implement as a sequence of verifiable units

Adapted from pstack's sequence-verifiable-units, test-behavior, and idempotency principles.

1. Split multi-step work into small units, each ending in a deterministic check.
2. Write behavior tests for the public contract before or alongside implementation.
3. Make retryable operations idempotent and bounded.
4. Validate untrusted input at system boundaries; keep domain decisions pure where practical.
5. Test observable behavior, not internal implementation details.
6. Run focused tests, then the complete required CI suite. Never merge while a required check is queued, running, or failing.
7. Report exact commit, check names, results, and what the checks do not prove.

## 3. Review and QA as independent gates

Adapted from gstack's review, browser QA, security review, and evidence-carrying release workflow.

Review the diff for:
- correctness, regressions, edge cases, and compatibility with current catalog/schema contracts;
- security boundaries, untrusted content, URL handling, secrets, permissions, and destructive operations;
- evidence provenance, source applicability, units, document identity, hash, and locator integrity;
- rights scope separation (PROCESS, DOWNLOAD, PUBLIC_DISPLAY);
- accessibility, mobile layout, performance, and browser behavior where relevant;
- missing tests, misleading claims, dead code, unnecessary dependencies, and operational costs.

For UI or browser changes, use an actual preview/browser check when available. A static test is not browser acceptance. For non-UI changes, test the real artifact or executable workflow, not a proxy.

## 4. Persistent knowledge compilation

Inspired by Andrej Karpathy's LLM Wiki pattern. This section is an independently written Roboscopia adaptation, not copied source code.

Maintain a durable, interlinked knowledge layer from immutable source records:
- Original source files and registered metadata remain immutable and authoritative.
- Derived pages may summarize manufacturers, robot models, CNC machines, components, concepts, comparisons, and known conflicts.
- Every technical statement links to a claim/evidence record with source identity, document version, SHA-256, and page/section/table locator where available.
- Distinguish verified facts, unverified candidates, unknowns, conflicts, and stale checks explicitly.
- When a new source disagrees with an existing claim, append a conflict record and preserve both source values; never silently overwrite the earlier claim.
- Update backlinks, affected entity pages, topic summaries, indexes, and a machine-readable change log.
- Run deterministic lint for missing provenance, broken links, duplicate identities, orphan pages, invalid schema, and stale freshness checks.
- Knowledge compilation is not factual approval, rights clearance, or publication permission.

## 5. Roboscopia non-bypassable rules

- Evidence extraction, source matching, document processing, factual verification, rights clearance, and public publication are separate stages.
- A URL, parser output, hash, locator, model match, or AI-generated summary alone does not prove a factual claim.
- Missing evidence triggers bounded automated enrichment/retry; unresolved material conflicts or identity ambiguity are quarantined.
- Unknown rights never mean permission. PROCESS and DOWNLOAD never imply PUBLIC_DISPLAY.
- Agents and skills cannot approve facts, grant rights, mutate canonical catalogs, or publish.
- Only the unified Publication Gate may return publication eligibility, and a positive decision does not itself perform publication.
- No deployment, DNS, Cloudflare, R2, billing, secrets, or production setting changes without explicit owner approval.
- Never claim tests, browser checks, source verification, or deployment that did not actually occur.

## 6. Completion report

Report:
1. What changed and why.
2. Exact files and commit/PR.
3. Focused and required CI results.
4. Evidence, rights, security, and browser limitations.
5. Any remaining retry/quarantine items.
6. Whether production was untouched.

Do not call a task complete while required checks are pending.
