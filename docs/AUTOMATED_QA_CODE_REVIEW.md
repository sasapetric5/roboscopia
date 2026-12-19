# Automated QA & Code Review

Roboscopia's QA/review gate is a deterministic, fail-closed aggregator for structured results supplied by trusted CI and review adapters.

## Required evidence
- Every declared required check must be present exactly once.
- Every required check must be completed with conclusion `success`; pending, skipped, neutral, cancelled, timed-out, failed, and unknown states do not pass.
- Findings use a fixed severity vocabulary (`blocker`, `critical`, `warning`, `info`) and categories: security, regression, test coverage, evidence/rights, catalog integrity, and maintainability.
- Blocker/critical findings stop the gate. Warnings remain visible in the report.

## Boundaries
This module validates structured evidence; it is not itself a source-code scanner, LLM reviewer, test runner, or security scanner. CI adapters must execute those checks and supply their results. It grants no network, filesystem, credential, catalog, rights, publication, merge, or deployment authority.

A green QA/review report does not override the independent evidence, rights, catalog-integrity, and publication gates. It never approves facts or public-display rights.
