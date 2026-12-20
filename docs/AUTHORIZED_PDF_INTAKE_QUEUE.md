# Authorized PDF Intake Queue

## Purpose

createAuthorizedPdfIntakeQueueHandler is the Node-side consumer for messages of kind authorized_pdf_intake. It connects queue delivery to the authorized Node executor without importing Cloudflare APIs, a database client, or a paid queue SDK.

## Message contract

A message is schema version 1 and contains a UUID job ID plus one exact candidate:
- HTTPS download URL, without credentials or a custom port;
- canonical source ID;
- robotsAllowed: true, produced by the preceding discovery stage.

Unknown message or candidate fields are rejected and acknowledged as terminal malformed input. The handler does not infer source permissions from the message; createAuthorizedPdfIntakeExecutor re-resolves the canonical source, document, model, and operation rights before network access.

## Durable adapter contract

The Node host injects four functions:
- claimJob(jobId): atomic claim of queued/expired work; returns a monotonically increasing claimVersion, or a terminal/active-lease response.
- execute(candidate, context): invokes the authorized PDF executor. Context includes job ID, claim version, and stable idempotency key.
- commitResult(summary): atomically commits the terminal job state only if the claim version is current. The compact summary contains no PDF bytes or extracted claim text.
- recordFailure(failure): records a bounded error code for operational diagnosis.

The executor's persistReport adapter receives jobId, claimVersion, and idempotencyKey from the queue context. It must be idempotent by job ID and acquired document hash. Queue delivery is at-least-once; the durable store must reject stale claim versions and prevent duplicate report creation. A deployment must use one consistent durable store implementation for claims, report receipts, and terminal job state.

## State and retry behavior

- malformed message: acknowledge; no execution;
- active lease: retry after the reported lease interval;
- terminal duplicate: acknowledge; no execution;
- rights/identity hold: commit as held; no publication;
- successfully persisted BOUND_FOR_REVIEW: commit as completed;
- persisted extraction/binding failure: commit as quarantined for audit;
- non-committable or transient execution failure: record bounded failure and retry with exponential delay capped at 15 minutes;
- stale claim: rejected by the durable adapter; message remains retryable.

## Safety boundary

This queue consumer does not grant source access, DOWNLOAD, PROCESS, or PUBLIC_DISPLAY rights. It does not approve facts, mutate the canonical catalog, or publish content. A successful acquisition remains BOUND_FOR_REVIEW.

## Deployment status

This PR adds and tests the Node queue-consumer contract. It does not connect a production Node host, configure a Cloudflare-to-Node bridge, add a database, enable source grants, activate API credentials, or deploy production execution. The existing Cloudflare Worker PDF parser boundary remains separate because its Node parser uses runtime capabilities unavailable in Workers.
