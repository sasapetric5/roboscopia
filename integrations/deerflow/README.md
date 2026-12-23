# DeerFlow ↔ Roboscopia integration

## Upstream pin

- Repository: https://github.com/bytedance/deer-flow
- Release: `v2.2.0`
- Commit: `58fc5bd5b8e6ea46538e9481ba06ca2a46e14e2a`
- Root project license: MIT. This is not a license conclusion for every transitive dependency, bundled skill, model, or provider.
- The complete upstream archive has **not** yet been downloaded or checksum-verified. See `UPSTREAM.lock.json`.

Roboscopia retains the complete upstream DeerFlow project as the intended runtime. This repository contains only the Roboscopia-side capability boundary; it does not reconstruct or replace DeerFlow.

## Responsibility split

DeerFlow is the agent runtime and workflow orchestrator. Roboscopia remains authoritative for canonical catalog records, registered sources, evidence extraction/matching, PROCESS/DOWNLOAD/PUBLIC_DISPLAY rights decisions, quarantine, and publication readiness.

The bridge in `capability-bridge.mjs` is transport-agnostic. A trusted server-side transport must authenticate the Gateway caller and supply the authenticated user/thread principal.

## Allowed capabilities in v1

| Operation | Effect |
| --- | --- |
| `catalog.read` | Read one robot or CNC record |
| `source.read` | Read one registered source |
| `evidence.read` | Read evidence for one catalog entity |
| `parol6.submit` | Submit to the existing guarded PAROL6 workflow |
| `parol6.status` | Read an owned PAROL6 job status |

There is no generic RPC, arbitrary URL fetch, shell, filesystem, SQL, MCP registration, candidate approval, rights grant, catalog write, publication, Git push/merge, or deployment capability.

## PAROL6 service adapter

`parol6-service-adapter.mjs` now composes the existing `Parol6JobRegistry` and fixed `createParol6WorkflowRunner` through explicit injected dependencies. It does not create a second registry or replace the workflow.

Submission order:
1. Re-check the registered source and PROCESS authorization on every attempt.
2. Create/retrieve the job through the existing durable registry using the bridge-derived, user/thread-scoped idempotency key.
3. Bind job ownership to the trusted user and thread using a durable ownership store.
4. Enqueue through a durable, idempotent dispatcher. Retrying the same request after a create/dispatch interruption re-attempts enqueue without creating a second job; the dispatcher must deduplicate by the same idempotency key.
5. A queue worker validates the queued message against the durable registry before invoking the existing fixed workflow runner.

Status reads first verify the authenticated user/thread owner, then return a bounded job-status view. The raw registry `/job/get` endpoint must never be exposed directly to DeerFlow.

**Current staging implementation:** `worker/parol6-queue.mjs` now provides an idempotent producer for the existing `ROBO_SPIDER_QUEUE`, a Cloudflare dispatcher adapter, owner-scoped status reads, and a checkpointed queue consumer using the PAROL6 methods on the existing `RoboscopiaSpiderLedgerDO`. `worker/parol6-cloudflare-services.mjs` composes those pieces with the existing DeerFlow service adapter, a durable registry view, and owner checks backed by the job record. Its default source gate uses the canonical PAROL6 Evidence Package and `robots.json` source record through the existing Rights Decision Engine; it permits only `PROCESS` for the user-supplied Library copy. The Durable Object keeps PAROL6 records in a separate storage key and fences writes by `claimVersion`. A separate named Durable Object stores a bounded, expiring global idempotency index, preventing one request key from creating different per-job records. The consumer rechecks the trusted `PROCESS` source gate before every uncompleted stage; a revoked grant becomes a terminal `needs_review` quarantine, while an unavailable gate causes retry without executing the stage. `integrations/deerflow/parol6-source-gate.mjs` now evaluates PROCESS against the exact committed PAROL6 Evidence Package and its unique canonical Source Registry record; it cannot grant DOWNLOAD, PUBLIC_DISPLAY, or redistribution. Any non-`passed` result in any of the five stages now stops the workflow in `needs_review`, not only unresolved rights. The new `scripts/parol6-stage-engine.mjs` also performs an independent PROCESS preflight in Research before Extraction can accept a research artifact, then repeats the rights evaluation in the Rights stage to detect expiry or revocation during a run. Extraction rejects missing, mismatched, or non-approved Research artifacts.

**Remaining integration boundary:** the queue consumer is not yet routed from `worker/roboscopia-worker.mjs`, because the five production stage handlers are not yet bound to the actual registered PAROL6 document/evidence pipeline. The existing local PAROL6 pipeline depends on local document bytes and Node filesystem/runtime facilities; it must not be copied blindly into a Cloudflare Worker. The authorized PDF intake worker is a separate flow and does not grant automatic permission to fetch or download the PAROL6 PDF. The default canonical `sourceGate` and durable owner check now exist in staging and are covered by integration tests. They have not yet been activated by a public Worker route or connected to a live DeerFlow Gateway. Queue adapter tests prove the adapter contract against the Durable Object test runtime, not a deployed Cloudflare end-to-end run. Do not activate queue submission until the trusted stage handlers and owner/source services are connected.

The bridge derives the idempotency key as SHA-256 over the trusted user ID, thread ID, and request ID. The registry persists it transactionally and rejects reuse with a different source. PROCESS authorization remains distinct from DOWNLOAD and PUBLIC_DISPLAY; no bridge call grants rights or approves evidence.

## Sandbox pilot profile

The example YAML selects DeerFlow's Docker AIO sandbox with network mode `isolated`. This is suitable for the first processing pilot because an already-authorized local document does not require outbound sandbox access. DeerFlow's restricted Docker networking requires the local Docker backend and Docker Engine 28+.

**Critical Docker trust boundary:** pure Docker AIO requires the Gateway to control the Docker daemon through the Docker socket. That socket is effectively root-equivalent on the Docker host. The complete DeerFlow stack and a dedicated Docker daemon must therefore run inside a disposable, single-tenant Linux VM. Never use a shared workstation or Roboscopia production Docker daemon. Treat the Gateway as privileged within that VM.

- Keep Gateway bound to loopback and behind authentication.
- Do not enable host bash, broad host mounts, or arbitrary MCP servers.
- Do not mount canonical Roboscopia data, credentials, or production files into the VM or sandbox.
- Do not add provider credentials or paid services without separate approval.
- Do not switch to unrestricted `open` egress as a workaround.

## Fixed five-stage handler adapter

`parol6-stage-handlers.mjs` binds the five existing PAROL6 stage functions to the DeerFlow workflow runner contract. It persists each successful stage artifact in the isolated filesystem store and returns only the bounded artifact reference to the workflow ledger. Later stages load and verify the prior artifact by job and stage identity. The Extraction handler requires an approved Research artifact, then independently rechecks PROCESS immediately before invoking the injected `extractAndAcquire` runtime boundary. The acquisition receipt is stored without its duplicate embedded extraction report; the extraction report itself remains available for Evidence matching.

The adapter does **not** implement the Linux PDF executor or connect to a live DeerFlow Gateway. `extractAndAcquire` must be supplied by a trusted runtime adapter running in the dedicated isolated Linux VM. Until that executor and pinned DeerFlow runtime are installed and tested end-to-end, this is a source-level integration boundary, not a completed DeerFlow runtime integration.

## Isolated stage artifact store

`scripts/parol6-artifact-store.mjs` adds a filesystem-backed, content-addressed JSON artifact store intended to run only inside the dedicated isolated DeerFlow Linux VM. It writes under per-job/per-stage directories, uses exclusive temporary files and no-overwrite hard-link publication, enforces a 1 MiB maximum, and returns the bounded `{key, sha256, contentType, byteSize}` reference persisted by the Durable Object. Reads re-check regular-file identity, byte size, JSON shape, and SHA-256. Invalid identities, path traversal, symlinked directories/files, tampered content, and conflicting writes fail closed. The store is not mounted into Cloudflare Workers and does not store PDFs in Durable Objects.

`tests/parol6-artifact-store.test.mjs` covers content-addressed round trips, idempotent writes, invalid identities/references, size limits, symlinked job directories, tampering, and cross-job/stage reference rejection. These are local filesystem contract tests; they do not prove that a Linux VM or DeerFlow runtime has been provisioned or connected.

## Verification status

The bridge, service adapter, Durable Object lease/checkpoint methods, and queue producer/consumer have source-level tests for allowlisting, principal handling, PROCESS authorization, ownership checks, idempotent enqueue retries, parallel claims, lease expiry, stale-worker fencing, five-stage checkpoints, and rights fail-closed behavior. These tests do not prove that the production source gate, ownership store, five trusted stage handlers, Worker queue routing, DeerFlow runtime, or isolated Linux VM are installed and connected. The complete pinned DeerFlow archive is still not downloaded or checksum-verified; no end-to-end runtime integration or production deployment is claimed.


## Gateway-backed extraction adapter (staging)

`integrations/deerflow/parol6-gateway-executor.mjs` implements the Node-to-DeerFlow Gateway transport used as the `extractPdfText` dependency of the fixed Linux stage handler. It resolves the job owner and document identity from trusted registry data, creates a deterministic owner-scoped thread, starts a retry-idempotent agent run, and accepts only the exact `parol6_extract_pdf` tool result from the SSE stream. It validates job/source/document/SHA/page count and page-number sequence; model prose is never treated as extraction evidence.

The Python intake manifest now carries a signed `ownerUserId`. The tool checks that identity against DeerFlow's server-authenticated `resolve_runtime_user_id(runtime)` before reading the file or acquiring a sandbox. The injected live Rights Engine callback remains mandatory and must re-evaluate PROCESS immediately before transfer.

This adapter is a tested source-level transport boundary only. It is not yet configured against an installed Gateway, custom agent, private intake mount, live Registry/Rights Engine, or pinned AIO image. It is not routed from the Cloudflare queue consumer. No provider credentials, internal auth secret, paid service, production route, or deployment has been added.


## Signed private intake writer (staging)

`integrations/deerflow/python/roboscopia_parol6_intake.py` stages an already-held PDF into the Gateway host's private intake directory. It resolves job identity from trusted dependencies, rechecks PROCESS before writing, signs an owner-bound schema `2.0.0` manifest, and is idempotent only for an exact same-content retry. It never fetches URLs or grants DOWNLOAD. The live Registry/Rights Engine callbacks and VM-local intake service are still operator integration tasks; no original PDF has been processed.


## Short-lived live PROCESS capability

The Node Gateway adapter now performs a fresh call to the canonical Roboscopia PROCESS gate immediately before each DeerFlow run. It signs the exact job/source/document/SHA/owner/thread identity into a 120-second HMAC capability passed only in LangGraph run `config.context`. The Python tool verifies it in `ToolRuntime.context` before sandbox initialization. This is a short-lived proof of a live Rights Engine decision, not a new legal grant; the internal `decisionId` is a deterministic reference to the scoped source-rights record and policy version. The shared capability secret is operator-managed and is not committed.


The new `parol6-live-process-authorizer.mjs` re-resolves the current job, evidence package and canonical source for every PROCESS decision, verifies owner/workflow/state/document/SHA, and invokes the existing Rights Decision Engine. It emits a decision receipt identifier (not a legal grant). Its resolver factory and revocation tests pass, but the actual storage lookups are still operator-injected and are not yet connected to a live Gateway/Worker Registry or Rights service. Manifest schema `2.1.0` and capability schema `1.1.0` make this distinction explicit.
