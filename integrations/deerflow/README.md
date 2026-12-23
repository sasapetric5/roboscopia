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

**Important integration boundary:** the adapter is concrete orchestration code, but the production implementations of `sourceGate`, `ownership`, and `dispatcher` must be bound to Roboscopia's existing durable authorization/storage/queue services. The repository review has not yet established a currently deployed durable dispatcher that meets this interface. Do not activate this adapter with in-memory fakes or treat the interface tests as proof of end-to-end execution.

The bridge derives the idempotency key as SHA-256 over the trusted user ID, thread ID, and request ID. The registry persists it transactionally and rejects reuse with a different source. PROCESS authorization remains distinct from DOWNLOAD and PUBLIC_DISPLAY; no bridge call grants rights or approves evidence.

## Sandbox pilot profile

The example YAML selects DeerFlow's Docker AIO sandbox with network mode `isolated`. This is suitable for the first processing pilot because an already-authorized local document does not require outbound sandbox access. DeerFlow's restricted Docker networking requires the local Docker backend and Docker Engine 28+.

**Critical Docker trust boundary:** pure Docker AIO requires the Gateway to control the Docker daemon through the Docker socket. That socket is effectively root-equivalent on the Docker host. The complete DeerFlow stack and a dedicated Docker daemon must therefore run inside a disposable, single-tenant Linux VM. Never use a shared workstation or Roboscopia production Docker daemon. Treat the Gateway as privileged within that VM.

- Keep Gateway bound to loopback and behind authentication.
- Do not enable host bash, broad host mounts, or arbitrary MCP servers.
- Do not mount canonical Roboscopia data, credentials, or production files into the VM or sandbox.
- Do not add provider credentials or paid services without separate approval.
- Do not switch to unrestricted `open` egress as a workaround.

## Verification status

The bridge and adapter have source-level tests for allowlisting, principal handling, source authorization, ownership checks, idempotent dispatch retries, and queue-worker validation. These tests do not prove that the production source gate, ownership store, durable dispatcher, DeerFlow runtime, or isolated Linux VM are installed and connected. The complete pinned DeerFlow archive is still not downloaded or checksum-verified; no end-to-end runtime integration or production deployment is claimed.
