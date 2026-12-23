# DeerFlow ↔ Roboscopia integration

## Upstream pin

- Repository: https://github.com/bytedance/deer-flow
- Release: `v2.2.0`
- Commit: `58fc5bd5b8e6ea46538e9481ba06ca2a46e14e2a`
- Root project license: MIT. This is not a license conclusion for every transitive dependency, bundled skill, model, or provider.
- The complete upstream archive has **not** yet been downloaded or checksum-verified. See `UPSTREAM.lock.json`.

Roboscopia retains the complete upstream DeerFlow project as the intended runtime. This repository contains only the Roboscopia-side capability boundary; it does not reconstruct or replace DeerFlow.

## Responsibility split

DeerFlow is the agent runtime and workflow orchestrator. Roboscopia remains authoritative for:

- canonical robot and CNC catalog records;
- registered sources and document identity;
- evidence extraction, matching, and factual verification;
- PROCESS, DOWNLOAD, PUBLIC_DISPLAY, and other rights decisions;
- quarantine and publication readiness.

The bridge in `capability-bridge.mjs` is transport-agnostic and intentionally does not start a server. A trusted server-side transport must authenticate the DeerFlow Gateway caller, bind the authenticated user/thread principal, and then invoke `handle(request, { principal })`.

## Allowed capabilities in v1

| Operation | Effect |
| --- | --- |
| `catalog.read` | Read one robot or CNC record through an injected read-only service |
| `source.read` | Read one registered source |
| `evidence.read` | Read evidence associated with one catalog entity |
| `parol6.submit` | Request the existing PAROL6 workflow for a registered source |
| `parol6.status` | Read an existing PAROL6 job status |

There is deliberately no generic RPC, arbitrary URL fetch, shell, filesystem, SQL, MCP registration, candidate approval, rights grant, catalog write, publication, Git push/merge, or deployment operation.

A PAROL6 submission must enter the existing workflow. That workflow and its existing source/rights/evidence gates remain responsible for authorization and quarantine. The bridge itself never grants PROCESS or DOWNLOAD permission and never treats a successful extraction as factual verification. Each submission derives a deterministic SHA-256 idempotency key from the trusted authenticated user ID, thread ID, and request ID. This namespaces keys for the existing global `Parol6JobRegistry` without exposing identity values. The registry persists the key and job atomically in its durable storage transaction, returns the original job for same-scope retries, and rejects a key reused with a different source. The bridge does not replace or emulate that durable ledger.

## Sandbox pilot profile

The example YAML selects DeerFlow's existing Docker AIO sandbox and sets network mode to `isolated`. This is the preferred first PAROL6 processing profile because processing an already-authorized local document does not require outbound sandbox access.

DeerFlow v2.2.0 documents restricted Docker sandbox networking as requiring the local Docker backend and Docker Engine 28 or newer. `isolated` denies all sandbox egress; do not switch to `open` as a workaround. If later research tasks need network access, design a separate narrowly scoped `allowlist` profile and test it independently.

**Critical Docker trust boundary:** pure Docker AIO mode requires the Gateway to control the Docker daemon (the Compose DooD overlay mounts the Docker socket). Access to that socket is effectively root-equivalent on that Docker host. The first pilot must therefore run the complete DeerFlow stack and its dedicated Docker daemon inside a disposable, single-tenant Linux VM. Never point it at a shared workstation or Roboscopia production Docker daemon. Treat the Gateway as privileged within that VM, even though the agent's commands run in isolated sandbox containers.

Additional runtime requirements:

- Keep the Gateway bound to loopback and behind authentication; do not expose the Gateway or sandbox control API publicly.
- Do not enable host bash, broad host mounts, or arbitrary MCP servers.
- Do not mount Roboscopia's canonical data, credentials, or production files into the VM or agent sandbox. Use the narrow bridge API only.
- Keep provider credentials out of prompts, source files, and sandbox environment unless separately approved and narrowly scoped.
- Use a fresh disposable DeerFlow thread for untrusted document processing.
- No provider key, external paid service, production endpoint, or production deployment is configured by this change.

## PAROL6 service adapter requirements

The existing `Parol6JobRegistry` provides durable idempotent creation and job-state reads, while `createParol6WorkflowRunner` executes the five trusted stages. They are separate modules; this PR does not claim that a complete queue dispatcher or DeerFlow service adapter already exists.

Before enabling `parol6.submit`, the injected service must:
1. validate the registered source and its PROCESS authorization through the existing Roboscopia gates;
2. create the job through `Parol6JobRegistry.create`, passing the bridge-derived scoped idempotency key;
3. durably dispatch the created job to the existing trusted PAROL6 runner without accepting agent-supplied handlers or code;
4. return the same durable job for a retry and never create a second workflow run for the same scoped key.

Before enabling `parol6.status`, the injected service must enforce ownership using the trusted principal. The current registry record does not itself persist a user/thread owner, so its raw `/job/get` interface must not be exposed directly to DeerFlow. The service must maintain an authenticated ownership mapping or use an equivalent per-tenant storage boundary. The bridge forwards the principal but cannot enforce ownership inside an injected service.

These are explicit runtime integration gates, not capabilities proven by the current source-level bridge tests.

## Bridge trust contract

The caller must supply an authenticated principal from the trusted transport. User identity and thread identity are not accepted from the request body. Every service receives that principal for tenant/thread scoping.

The bridge enforces exact request shapes, operation allowlisting, bounded JSON payloads, bounded results, and fail-closed errors. Service implementations must be read-only except for `parol6.submit`, which may only enqueue the existing guarded workflow. The bridge rejects workflow results that claim catalog mutation, automatic approval, rights decisions, or publication.

This module is not a network authentication system. Do not expose it directly as an HTTP endpoint without a separately reviewed authentication, authorization, rate-limit, and request-signature layer.

## Verification status

The contract and tests are source-level work. They do not prove that DeerFlow has been downloaded, installed, configured, or connected to an isolated Linux/Docker host; nor do they prove PAROL6 end-to-end runtime behavior. Those require the complete pinned upstream checkout and an isolated runtime environment.
