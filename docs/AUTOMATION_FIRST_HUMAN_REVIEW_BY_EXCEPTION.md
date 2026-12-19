# Automation First, Human Review by Exception

## Required platform policy

Roboscopia defaults to automated processing. Human review is reserved for unresolved material conflicts, ambiguous matches, non-scalar values that cannot be deterministically normalized, and identity/configuration conflicts that remain unresolved after automated checks and retries.

## Routing

| Condition | Automated route |
| --- | --- |
| Exact source, document, SHA-256, locator, model/configuration identity and unambiguous value match | Automated processing; not factual approval |
| Missing evidence or identity proof | Hold and retry automatically |
| Potentially stale document | Automatically request/locate a newer source |
| Ambiguous match, unresolved value/unit/model/configuration/source conflict | Exception review only after automated resolution attempts |
| Unclear rights | Block the affected operation/publication; retry rights verification where possible |
| Unknown configuration or model identity | Automated registry resolution/retry; quarantine; exception review only if unresolved |

## Independent rights gate

Evidence matching and processing never grant publication rights. PUBLIC_DISPLAY requires explicit, document/asset-scoped permission through the Rights Decision Engine. Missing or unclear permission blocks public display even when extraction and matching are successful.

## Safety invariants

- The matching queue is read-only and cannot mutate canonical catalog records.
- Automated processing is not automatic factual approval.
- No publication action is performed by the matching queue.
- Unknown policy statuses fail closed to automatic hold/retry and never become silently approved.
- Human review is represented as an exception route, not a mandatory step for every comparison.

## PAROL6 integration

The PAROL6 matching queue preserves all exact model/document-scoped results for audit, but routes routine value_match_unverified matches to automated processing. Only the unresolved exception classes are marked human_review_required. The queue separately reports automated processing, automatic hold/retry, automatic refresh and exception-review counts.
