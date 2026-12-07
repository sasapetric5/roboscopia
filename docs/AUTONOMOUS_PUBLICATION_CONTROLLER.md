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
