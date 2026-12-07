# Progressive Publication Policy

Policy version: 1.1.0  
Status: implementation proposal on an isolated feature branch  
Scope: page-level publication readiness for robotics and CNC profiles

## Purpose

Roboscopia must not confuse an incomplete profile with an unreliable profile. The platform should publish useful, source-backed information progressively, while excluding unsupported claims and uncleared media.

The policy is deliberately strict about truth, provenance, security and rights, but proportionate about completeness and editorial polish.

## Publication unit

A page may contain a subset of the fields available for a model. A field is displayable only when its own claim has:
- a stable claim identifier and an unambiguous model/configuration scope;
- a value and unit/qualifier where applicable;
- a source reference and locator (page, table, section or equivalent);
- a verification state suitable for public display.

Missing optional fields are omitted or labelled "not stated in the available source". They are not guessed, and their absence does not fail the page.

A profile can therefore publish six well-supported specifications while four unavailable specifications remain absent or in the private review queue. The page-level facts gate passes only when every claim actually displayed on the page is eligible under the claim-level policy.

## Hard publication gates

These gates can prevent publication:

| Gate | Pass condition |
|---|---|
| content | Minimum useful profile structure exists; this is not a requirement to fill every optional field. |
| facts | Every displayed factual claim is verified for the exact model/configuration and its value, unit and qualifiers. Unverified claims are omitted. |
| provenance | Every displayed claim has traceable source provenance and an evidence locator. |
| media_rights | Every attached public media asset has asset-specific permission for the intended operation. If the page has no media, use `not_applicable` with `NO_MEDIA_ATTACHED`. |
| security | Page content and referenced assets pass the applicable security checks. |
| duplicates | Model identity is sufficiently resolved to avoid publishing a page under the wrong product identity. |

A hard gate with `needs_verification` holds the page for verification. A hard gate with `failed` or `quarantine` quarantines it. No confidence score or other passing gate may override a hard failure.

## Advisory publication gates

These gates create a visible improvement backlog but do not by themselves withhold a page that passes every hard gate:

- `seo`: title, description, duplicate metadata, structured data, language metadata and other discoverability improvements.
- `internal_links`: missing, weak or broken internal navigation links.
- `external_sources`: optional outbound references and editorial link quality. This does not replace the hard provenance requirement for displayed claims.
- `freshness`: recommended re-checks and source recency. A stale or safety-critical claim must be removed or held through the facts gate; freshness warnings cannot be used to keep an unsafe claim visible.

Advisory findings are returned as `publicationWarnings` and remain visible to the improvement queue. They must not be silently discarded.

## Media is independent from text

A page can be text-only. Missing image/video permission means the affected asset is excluded; it does not invalidate separately verified text. A media-rights failure blocks use of that asset and must block the page only if the page attempts to include that asset. Search-result presence, provider metadata or an AI confidence score is not rights evidence.

Permissions remain operation-specific (for example DISPLAY, EMBED, DOWNLOAD, PROCESS, STORE and COMMERCIAL_USE). Permission for one operation does not imply another.

## Required behavior for partial and conflicting data

- Publish verified fields only; omit unsupported fields.
- Preserve manufacturer claims and independent test results as distinct claim types.
- Preserve conflicting source values as separate evidence; do not average, choose silently or auto-approve.
- Escalate ambiguous model variants, units, rated-vs-maximum payloads and other applicability qualifiers.
- A conflict in a claim that is not displayed does not automatically block unrelated verified claims, unless it creates uncertainty about model identity or another hard-gate condition.
- Duplicate page titles/descriptions are advisory SEO findings; duplicate or conflicting model identity is a hard-gate issue.
- A non-200 page response fails the hard content gate; it is not downgraded to an SEO warning.
- Keep immutable decision history and retain the rule version used for each decision.

## Migration and compatibility notes

The current evaluator historically treated all ten gates as equally mandatory. Version 1.1.0 separates six hard gates from four advisory gates and adds `not_applicable` for genuinely inapplicable checks. Missing hard-gate reports remain blocking. Malformed gate status remains fail-closed.

Before this policy is integrated into any production branch, all adapters must be checked to ensure they:
1. report facts/provenance for displayed claims rather than completeness of the entire source document;
2. report `media_rights: not_applicable` only when no media is attached;
3. route stale safety-critical claims to the facts gate;
4. retain advisory findings in the review/improvement queue;
5. never interpret a crawler report as factual, provenance, security or rights verification.

This policy evaluator only calculates readiness. It does not publish, change catalog records, approve claims or grant media rights.
