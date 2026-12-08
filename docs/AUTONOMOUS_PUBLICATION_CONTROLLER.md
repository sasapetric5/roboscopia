# Autonomous Publication Controller

The autonomous controller connects the existing ten-gate Publication Readiness
Engine to a fail-closed publication workflow.

## Decision flow

- All ten required gates pass: AUTO_PUBLISH; persist the audit, then invoke the publisher. No owner approval is requested.
- Any gate needs verification and none hard-fail: HUMAN_REVIEW; persist the audit and enqueue only this exception.
- Any gate fails or is quarantined: BLOCKED; persist the audit and enqueue the blocked exception. The publisher is never called.
- If audit persistence fails, stop before publication.
- Publisher failure is recorded as PUBLICATION_FAILED, never as a successful publication.

## Integration contract

The caller must supply actual reports for content, facts, provenance, media
rights, SEO, internal links, external sources, security, duplicates and
freshness. Factual verification does not grant photo/video rights; every asset
must independently pass the media-rights gate.

The caller must connect recordAudit to durable append-only storage,
enqueueHumanReview to the exception queue, and publish to the canonical
catalog/page writer. The controller does not invent gate results, grant
licences or write catalog data by itself.

PAROL6 remains a restricted processing-only pilot and is not eligible for
automatic publication unless separate publication rights are established.

## Owner-only quarantine exception review

Manual review is not a routine approval stage. It is offered only when the
both the dedicated publication-rights gate and media-rights gate have passed and another gate has quarantined the
candidate. Unknown or failed publication or media rights keep the candidate restricted and remove
all owner controls.

The owner can request a new automated check, keep the candidate quarantined,
or reject it. These actions never approve publication, mutate catalogue facts,
or bypass any remaining gate. The publication-rights report must be an explicit, document-scoped Rights Engine result, and the hosting adapter must authenticate the owner;
without a real authenticator, decisions fail closed.
