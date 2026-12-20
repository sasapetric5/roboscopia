# Durable PDF Intake Ledger

## Purpose

The existing Roboscopia Durable Object ledger now has a separate PDF-intake state record. It is stored under \`pdfIntakeJob\`, not the crawler's existing \`job\` key, so the two job lifecycles cannot overwrite each other.

## Endpoints

All endpoints are internal Durable Object calls using POST and JSON. The caller must address the object using a stable \`job:<UUID>\` identity.

### Enqueue

\`/job/pdf-intake-enqueue\`

Required fields: \`jobId\`, canonical \`sourceId\`, \`documentId\`, exact HTTPS \`downloadUrl\`, \`deliveryHost\`, and millisecond \`now\`.

The ledger rejects URL credentials, custom ports, non-HTTPS URLs, and delivery-host mismatches. Repeating the same immutable identity is idempotent; changing source, document, URL, or host under the same job ID returns a conflict.

### Claim

\`/job/pdf-intake-claim\`

The first claim and expired-lease reclamation atomically move queued work to \`starting\`. Each claim increments \`claimVersion\`. Concurrent deliveries receive a retry delay; terminal jobs cannot restart. A stale worker cannot commit after a newer claim has been issued.

### Result

\`/job/pdf-intake-result\`

A terminal summary is accepted only for the active claim version and exact source/document identity. Supported states are \`completed\`, \`held\`, and \`quarantined\`. A \`completed\` or \`quarantined\` report must already be persisted by the execution host. Repeated identical results are idempotent.

The ledger stores only a compact metadata summary: identifiers, SHA-256, candidate count, bounded reason codes and timestamps. It rejects unknown fields, oversized summaries, and any attempt to set publication, catalog mutation, or factual verification to true.

### Read

\`/job/pdf-intake-get\` returns the compact state for audit and recovery.

## Runtime boundary

This PR adds the durable ledger lifecycle and its concurrency/idempotency tests. It does not dispatch PDF jobs from the Cloudflare queue, expose a public ledger route, provide a Node execution host, or bridge Worker and Node runtimes. The Node PDF parser remains separate because it depends on Node capabilities unavailable in Cloudflare Workers.

The next integration must provide an authenticated, private Worker-to-Node handoff (or a separately approved Node host) and must persist the actual evidence report before the ledger accepts a completed/quarantined terminal result. No source grants or rights are created by this ledger.
