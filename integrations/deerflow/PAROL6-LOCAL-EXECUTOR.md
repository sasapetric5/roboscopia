# PAROL6 local PDF executor

The staging adapter in `parol6-local-pdf-executor.mjs` is the Node/Linux boundary expected by the fixed five-stage handler factory.

## Binding

Inside the dedicated, single-tenant Linux VM, use the composed factory:

```js
const handlers = createParol6LinuxStageHandlers({
  evidencePackage,
  db,
  canonicalSource,
  artifactStore,
  intakeRoot: "/var/lib/roboscopia/parol6-intake",
  extractPdfText: deerFlowAioSandboxPdfExtractor,
});
```

The factory binds `createParol6LocalPdfExecutor` directly to the fixed PAROL6 stage handlers. `extractPdfText` is mandatory: it must be a runtime adapter that transfers the bytes into the DeerFlow AIO sandbox, runs the pinned Poppler extractor there, and returns the bounded text. The factory fails closed if that adapter is absent. Do not pass the exported `extractPdfTextFromBytes` helper in production; it spawns Poppler in the Gateway process and is not a sandbox boundary. It accepts either a trusted `intakeStore` or an `intakeRoot` from which it creates the built-in read-only private intake store. Do not supply both. The built-in layout is `<intakeRoot>/<jobId>/<registered localFileName>`; root and job directories must be private (`0700`) and the PDF must be a single-link regular file with mode `0600`.

```js
readLocalPdf({ jobId, sourceId, signal }) -> Promise<{ bytes: Uint8Array, fileName: string }>
```

A custom intake store must resolve the already-held user-supplied file from a private, job-scoped intake directory. It must not fetch a URL, accept a path from a queue message, or expose arbitrary filesystem reads. The returned filename must exactly match the registered Evidence Package filename.

## Execution gates

1. Verify the job ID and exact registered source ID.
2. Re-evaluate the narrowly scoped `PROCESS` permission.
3. Read the local PDF through the trusted intake store.
4. Check PDF signature, 25 MiB size ceiling, exact registered filename, and SHA-256.
5. Run `pdftotext` through stdin (no caller-supplied file path), with a 30-second timeout, 12 MiB output ceiling, and AbortSignal cancellation.
6. Extract evidence candidates and retain only candidates whose PDF pages are covered by registered locators.
7. Require the registered 402-page document identity and issue the PROCESS acquisition receipt.
8. Return the extraction report and receipt to the existing Extraction stage. The stage handler performs its own post-callback cancellation check before checkpointing.

The executor does not download the source PDF, grant DOWNLOAD or PUBLIC_DISPLAY, perform OCR, approve claims, mutate the catalog, or publish content.

## Pinned DeerFlow AIO API findings (v2.2.0)

The pinned upstream source has now been inspected directly:

- `ensure_sandbox_initialized_async(runtime)` is the supported async tool entry point. It checks the sandbox execution authorization, resolves the authenticated user and thread from the DeerFlow runtime, and uses the provider's identity-scoped lookup/acquisition path.
- `AioSandboxProvider.acquire_async(thread_id, user_id=...)` and `get_scoped(sandbox_id, thread_id=..., user_id=...)` enforce the provider's user/thread identity mapping. Do not create a second provider instance in the Node worker or reuse a sandbox ID without this identity scope.
- The sandbox interface provides `update_file(path, content: bytes)` for binary PDF transfer, `execute_command(command, timeout=...)` for in-container extraction, and `download_file(path, max_bytes=...)` for bounded text retrieval. The AIO implementation uses the binary file API for `update_file` and enforces a maximum download size for `download_file`.
- The sandbox's `execute_command` returns output text rather than a structured process result. A production adapter must use an explicit, unambiguous exit-status protocol and must treat missing/ambiguous status as failure. It must also verify the pinned sandbox image contains the required Poppler executable; do not assume that from the Python interface.

**Important boundary discovered:** these sandbox helpers are Python APIs tied to DeerFlow's `ToolRuntime`, not a callable Node API. The existing Node `extractPdfText` callback cannot directly invoke them. Therefore the next implementation must provide a trusted, authenticated Gateway-side adapter (or a DeerFlow-native tool invoked through an authenticated internal transport) that receives only the job-scoped request and obtains user/thread identity from trusted server context. It must not accept caller-supplied user IDs, start a second provider in the Node worker, expose the Docker socket, or fall back to host `spawn`.

The adapter must preserve the current boundaries: upload only the already-staged PDF, re-check PROCESS immediately before execution, use the per-user/thread AIO sandbox, keep the sandbox egress isolated, enforce PDF/text/time limits, return only bounded extraction output plus a receipt, and clean temporary files on success, failure, timeout, and cancellation. Until that Gateway-side transport exists and is tested against the pinned runtime, the injected callback remains intentionally unbound.

## Verified DeerFlow tool-registration decision (v2.2.0)

Further inspection resolved which upstream integration surface is appropriate:

- `get_available_tools()` resolves operator-configured `tools[].use` entries to LangChain `BaseTool` instances. A normal async LangChain tool receives DeerFlow's injected `ToolRuntime` and can call the supported `sandbox_authorization_scope_async(runtime)` plus `ensure_sandbox_initialized_async(runtime)` helpers.
- The `plugins:` extension `ModelTool` contract is **not** the correct direct PDF executor boundary: its public handler receives `ToolContext` (principal, settings, thread ID), not the LangChain `ToolRuntime`. The extension wrapper therefore does not hand the tool the runtime state/config needed by DeerFlow's supported sandbox initialization and authorization lifecycle. Calling `AioSandboxProvider.acquire_async` directly from that plugin would bypass the normal sandbox authorization/lease lifecycle and is rejected as an implementation approach.
- The selected integration shape is a small, operator-installed Python package exposing an async LangChain `BaseTool` through the existing config-defined `tools[].use` path. It must receive the real injected `ToolRuntime`, enter DeerFlow's authorization scope, and use `ensure_sandbox_initialized_async(runtime)` rather than constructing or independently acquiring a provider.
- The tool must not accept arbitrary filesystem paths, URLs, shell commands, sandbox IDs, user IDs, or thread IDs from the model. It accepts only a strict PAROL6 job identifier; trusted Gateway-side code resolves that ID to the already-staged private intake file and validates source identity, filename, PROCESS grant, PDF signature, SHA-256, and byte ceiling before transfer.
- The tool transfers bytes with `sandbox.update_file(fixed_path, bytes)`, executes only a fixed Poppler command against a fixed sandbox path, obtains the text with `sandbox.download_file(fixed_output_path, max_bytes=...)`, and returns a bounded result. DeerFlow's abstract sandbox API documents `execute_command` timeout as optional and notes some remote providers may ignore it; therefore the tool must additionally use the sandbox provider's configured hard timeout and enforce a bounded post-execution result. It must not assume that the optional `timeout` argument alone guarantees termination.
- The AIO sandbox implementation documents binary `update_file` and bounded `download_file`. Its command API returns text, not a structured exit-code object, so the adapter must verify a unique status marker and treat missing, duplicated, or malformed status as failure. The deployed image must be pinned by digest and tested to contain the expected Poppler binary before the pilot is allowed to run.
- The Python tool is an operator-controlled Gateway extension and therefore executes trusted code with Gateway privileges. Its host-side intake reader must be narrowly scoped to one configured private intake root, open files without following symlinks, enforce owner/mode/link-count/size checks, and never expose the root path or file bytes to model-generated shell arguments.

This is a source-verified integration decision, not an installed package or a running adapter. The pinned DeerFlow runtime, package, Poppler image, authenticated job-to-intake resolver, and end-to-end cancellation/cleanup tests are still outstanding. Do not wire a Node-to-Gateway callback or claim PDF extraction is connected until those pieces exist.

## Current limitation

This is source-level integration code with injectable intake and extraction boundaries. The Node-side factory now requires a DeerFlow AIO sandbox-backed text extractor and will not silently fall back to executing Poppler in the Gateway process. That AIO adapter has not yet been implemented or bound to a live Gateway, and the system has not been installed in a dedicated Linux VM or run against the original PAROL6 PDF in this session. CI tests can verify the contracts and fail-closed behavior, but cannot substitute for that real-document pilot.


## Python AIO tool implementation (staging)

The first Python implementation now exists at `integrations/deerflow/python/roboscopia_parol6_tool.py`. It exposes `create_parol6_pdf_tool(...)`, which creates a LangChain async tool with exactly one model-visible argument: `job_id`. DeerFlow injects its `Runtime`; the tool enters the pinned sandbox authorization scope and calls `ensure_sandbox_initialized_async(runtime)`.

The trusted operator must inject two dependencies:

- `resolve_job(job_id)`: resolves the authoritative PAROL6 ledger record (job, source, registered filename, document identity, expected SHA-256 and current PROCESS eligibility). It must not accept model-supplied paths or identities.
- `assert_process(record, runtime)`: re-evaluates the current PROCESS grant against the canonical source and authenticated run context immediately before reading/transferring the PDF. It must return the literal boolean `True` only on approval.

The intake reader is limited to `<configured-root>/<jobId>/<registered filename>`, rejects symlinks and non-regular/multi-link files, enforces owner and private POSIX modes, checks PDF signature, size and SHA-256. The tool transfers bytes to fixed sandbox paths, runs a fixed Poppler command, requires one explicit exit marker, downloads bounded UTF-8 output, and converts form-feed page separators into explicit `[PAGE n]` labels. Temporary files are removed in a `finally` block; cancellation is re-raised after cleanup is attempted.

A standard-library unittest suite and a dedicated Python 3.12 GitHub Actions workflow were added. These test the local intake and output contracts without requiring DeerFlow dependencies.

**Not yet complete / not yet verified:** the operator resolver and rights callback have not been implemented or bound to the live PAROL6 ledger; no pinned DeerFlow environment has imported/registered this package; the sandbox image digest and Poppler binary have not been verified; no actual AIO command, timeout, cancellation or cleanup has been exercised against a running sandbox. The Python CI tests validate the pure local contracts only. This is not yet an end-to-end Gateway adapter or a processed original PAROL6 PDF.


## Python tool contract CI result

The dedicated Python 3.12 workflow passed on staging commit `0b10e05e77108f58611489038ca71099658db2f6`: **9 tests passed**. In addition to the six intake/format tests, three factory tests use stubbed DeerFlow APIs to verify that a valid job enters the authorization scope, initializes the sandbox, transfers the registered PDF to the fixed path, preserves page labels, attempts cleanup, rejects PROCESS denial before sandbox creation, and rejects malformed job IDs before trusted resolution.

These are deterministic unit/contract tests. The DeerFlow APIs are stubbed; they do not prove import/registration against an installed pinned DeerFlow runtime, nor actual sandbox execution, cancellation behavior in AIO, Poppler availability, or processing of the original PAROL6 PDF.


## Authenticated DeerFlow Gateway transport (staging)

```js
import { createDeerFlowGatewayPdfExtractor } from "./parol6-gateway-executor.mjs";
import { createParol6ProcessGate } from "./parol6-source-gate.mjs";

const processGate = createParol6ProcessGate({
  evidencePackage,
  sourceRecords: db.sources,
});
const deerFlowPdfExtractor = createDeerFlowGatewayPdfExtractor({
  gatewayUrl: "http://127.0.0.1:2026",
  internalToken: process.env.DEER_FLOW_INTERNAL_AUTH_TOKEN,
  processCapabilitySecret: process.env.ROBO_PAROL6_PROCESS_CAPABILITY_SECRET,
  assertProcess: ({ sourceId, ownerUserId, threadId }) =>
    processGate.assertProcessAllowed({
      sourceId,
      principal: { authenticated: true, userId: ownerUserId, threadId },
    }),
  assistantId: "roboscopia-parol6-extractor",
  resolveJob: async jobId => {
    const job = await parol6Registry.get(jobId);
    if (!job?.ok || !job.job) return null;
    return {
      jobId: job.job.jobId,
      userId: job.job.userId,
      workflowId: job.job.workflowId,
      status: job.job.status,
      sourceId: job.job.sourceId,
      documentId: evidencePackage.id,
      sha256: evidencePackage.document.sha256,
    };
  },
});

const handlers = createParol6LinuxStageHandlers({
  evidencePackage,
  db,
  canonicalSource,
  artifactStore,
  intakeRoot: "/var/lib/roboscopia/parol6-intake",
  extractPdfText: deerFlowPdfExtractor,
});
```

The adapter is implemented in `parol6-gateway-executor.mjs`. It uses the pinned v2.2.0 Gateway's LangGraph-compatible API:

1. Resolve the job owner and exact source/document/SHA from the trusted Roboscopia registry. The model cannot supply an owner ID.
2. Create or reuse a deterministic, owner-scoped DeerFlow thread for this exact job/document.
3. Start the configured `roboscopia-parol6-extractor` agent with a stable `Idempotency-Key`.
4. Read only the SSE tool-call/result events. The agent must call `parol6_extract_pdf` exactly once with exactly one argument, `job_id`; assistant prose is never accepted as extraction output.
5. Verify the returned job/source/document/SHA/page count and sequential `[PAGE n]` markers before returning text to the existing Node extraction engine.

The transport uses DeerFlow Internal Auth headers (`X-DeerFlow-Internal-Token` and `X-DeerFlow-Owner-User-Id`). The owner value comes from the trusted job registry. Immediately before the run, the Node adapter re-evaluates the canonical PROCESS gate and signs a 120-second capability bound to job/source/document/SHA/owner/DeerFlow thread. It passes that capability only through LangGraph run `config.context`; DeerFlow places it in `ToolRuntime.context`, not the checkpoint-persisted `configurable` section. The Python tool verifies the HMAC, expiry, owner and exact runtime thread before transfer. The shared `ROBO_PAROL6_PROCESS_CAPABILITY_SECRET` must be configured by the operator in the Node intake/runner and Gateway tool environment; the Gateway internal token is a separate secret. No secret is committed. The Gateway base URL is operator configuration and must remain on a private VM/container network, never a model-controlled URL.

The Python tool's signed manifest now includes `ownerUserId`. Before any PDF read or sandbox initialization, the tool resolves DeerFlow's authenticated runtime user through the pinned `resolve_runtime_user_id(runtime)` helper and requires it to match the manifest owner after DeerFlow's safe-ID normalization. The injected `assert_process` callback should be `create_signed_process_assertion(capability_secret=...)`; it verifies the short-lived capability issued by the live Node Rights Engine check. The HMAC manifest is an integrity snapshot, not a substitute for this per-run authorization. The deterministic `decisionId` is an internal reference derived from the exact scoped rights record and policy version; it is not a new legal grant.

**Operator prerequisite:** the custom agent named `roboscopia-parol6-extractor` must be configured with this Python tool and no other tools. Its instructions must direct it to call that tool exactly once. The Node adapter rejects any other tool call, multiple calls, a missing result, a mismatched tool-call ID, a missing `end` frame, an oversized response, or any identity/page mismatch. A model response alone can never satisfy the extraction stage.

The deterministic DeerFlow thread is retained for retry/idempotency and audit. It contains the tool result (including extracted text), so the isolated VM must apply a documented retention/deletion policy. Do not enable this transport until the private intake mount is available to the Gateway host and the signed manifest writer, live Rights Engine callback, custom agent, internal token, pinned Gateway and AIO sandbox image have all been installed and tested together.

**Current status:** this is an implemented and unit-testable transport adapter, not a live Gateway connection. No Gateway token, provider credential, custom agent, Linux VM, sandbox image digest, or live PAROL6 resolver has been configured. The adapter is not routed from the Cloudflare queue consumer, and the original PAROL6 PDF has not been processed. The queue consumer and stage handlers remain unactivated.


## Trusted private intake writer (staging)

`integrations/deerflow/python/roboscopia_parol6_intake.py` now provides `create_parol6_private_intake_writer(...)`. The trusted intake service supplies only a `jobId`, already-held PDF bytes, and a server-owned context. The writer resolves the exact job/source/document/filename/SHA/owner from the trusted Registry and calls an injected live PROCESS checker before staging.

The PROCESS callback must return exactly `{operation: "PROCESS", status: "APPROVED", decisionId, evaluatedAt}`. The writer refuses `DOWNLOAD`, missing/expired/ambiguous grants, owner/source/document mismatch, PDF signature or SHA mismatch, symlinks, non-private directories, and existing job IDs with different content. It writes the PDF and HMAC-signed schema `2.0.0` manifest into a private `0700` job directory with `0600` files. Repeating the same job/content is idempotent; a conflicting retry fails closed. The manifest binds `ownerUserId` as well as source, document, filename, SHA-256 and the narrowly scoped PROCESS decision.

This writer does not fetch URLs or download manufacturer documents. Its caller must supply an already-held, user-supplied local copy and must not bypass the separate rights gate. The Gateway tool still re-checks the authenticated DeerFlow runtime owner and live PROCESS grant immediately before sandbox transfer.

Example operator composition:

```python
from roboscopia_parol6_intake import create_parol6_private_intake_writer

stage_pdf = create_parol6_private_intake_writer(
    intake_root="/var/lib/roboscopia/parol6-intake",
    manifest_secret=manifest_key,
    resolve_job=resolve_canonical_parol6_job,
    assert_process=recheck_live_process_rights,
)
receipt = await stage_pdf(job_id, already_held_pdf_bytes, trusted_context)
```

**Current status:** the private intake writer, signed resolver, authenticated Gateway transport, and isolated-tool contract are implemented and unit-tested. They are not yet composed with the live Roboscopia Registry/Rights Engine, no VM-local intake service or shared private mount is running, and the Gateway/AIO runtime is not installed. No original PAROL6 PDF has been processed.


## Signed runtime PROCESS capability

The Gateway transport requires a live `assertProcess` dependency. The recommended binding is the existing `createParol6ProcessGate`, which evaluates the canonical Evidence Package and unique Source Registry record immediately before each DeerFlow run. A successful decision carries a deterministic internal authorization reference and evaluation timestamp. The Node adapter signs those values together with the exact job/document identity and a 120-second expiry, then passes the signed envelope through run `config.context`.

The Python tool must be configured with `create_signed_process_assertion(capability_secret=...)`. DeerFlow's pinned Gateway maps run `config.context` into `ToolRuntime.context` and injects the current `thread_id`; the tool verifies the signed envelope against that thread and the authenticated runtime owner. No token is placed in the model prompt or checkpoint-persisted `configurable` values. Any mismatch, expired capability, revoked/denied live gate, or invalid signature stops before sandbox initialization.



## Signed PROCESS capability verification

The Gateway adapter now performs a fresh live PROCESS authorization check immediately before starting the DeerFlow run. It signs a short-lived (maximum 120 seconds) capability bound to the exact job, source, document ID, PDF SHA-256, owner, DeerFlow thread, grant ID, and evaluation timestamp. The Python tool independently verifies the HMAC, exact schema, all identity fields, operation=`PROCESS`, status=`APPROVED`, issue/expiry window, and freshness before it reads the intake PDF or initializes the sandbox. `DOWNLOAD` and `PUBLIC_DISPLAY` are not accepted by this capability. The manifest HMAC key and PROCESS capability HMAC key must be separate operator-managed secrets; neither belongs in Git. Unit tests cover tampering, cross-owner/thread/document substitution, operation/status substitution, missing context, stale/expired/future/overlong capability windows. This remains a cryptographic contract test; the secrets and live Rights Engine have not been installed in a DeerFlow VM.


## Complete tool-call stream parsing

The Gateway adapter requests the pinned DeerFlow `updates` stream mode, not `messages-tuple`. The latter is a token/message-chunk stream and can emit partial `AIMessageChunk` tool-call deltas; treating each chunk as a complete call would reject valid runs or, worse, parse an incomplete argument set. `updates` carries completed node-state messages. The adapter walks the bounded update payload, accepts exactly one complete `AIMessage` call to `parol6_extract_pdf` and its matching `ToolMessage`, then checks the final `end` event and the complete identity/page envelope. Tests now exercise actual `updates`-shaped SSE payloads and retry reuse of the deterministic thread and idempotency key. This is validated against the pinned serializer/stream-mode contract but still needs an integration test against a running DeerFlow Gateway.


## Retry idempotency and fresh rights checks

The Gateway idempotency key is now derived from the stable owner/job/source/document/SHA identity and extractor contract version, not from the timestamped PROCESS capability. A retry therefore addresses the same DeerFlow run even when it obtains a newly evaluated short-lived rights capability. Each attempt still re-checks live PROCESS before contacting the run endpoint; the capability is separately signed and time-bounded. The Node contract test advances the clock between retries and asserts that the capability timestamp changes while the Gateway idempotency key remains identical. A later explicit retry after a terminally failed run must be represented by a new, auditable attempt/version in the PAROL6 job ledger; it must not be manufactured by the model or silently bypass run idempotency.


## Durable stream-gap recovery

If DeerFlow reports the pinned Gateway's `stream_replay_gap` event after an idempotent retry, the adapter now reloads the owner-scoped thread state through the authenticated Gateway endpoint. It extracts only the single complete PAROL6 tool call and its matching tool result, then applies the same job/source/document/SHA/page checks. It does not accept assistant prose or a missing/ambiguous result. Recovery is bounded to the same 12 MiB response limit and is covered by positive and negative contract tests. This makes a lost SSE connection recoverable when the durable thread checkpoint contains the completed tool result; if the result is absent, the workflow fails closed and requires an explicit ledger-managed retry attempt.


## Fresh PROCESS decision binding (staging)

`parol6-live-process-authorizer.mjs` adds a strict authorization adapter for the Gateway executor. It accepts only a trusted `resolveAuthoritativeContext` callback, and calls it again for every run using the exact job/source/document identity. It checks the current job owner, workflow, running state, source/document/SHA identity, then re-evaluates the current Evidence Package against the canonical source using the existing Rights Decision Engine. It returns a signed-capability input containing a deterministic `decisionId`, not a fabricated legal `grantId`.

Example composition (all resolvers below are operator-owned adapters to the existing durable PAROL6 job registry and canonical source/evidence stores; they are not supplied by the model):

```js
import { createParol6LiveProcessAuthorizer } from "./parol6-live-process-authorizer.mjs";
import { createDeerFlowGatewayPdfExtractor } from "./parol6-gateway-executor.mjs";

const assertProcess = createParol6LiveProcessAuthorizer({
  resolveAuthoritativeContext: async ({ jobId, sourceId, documentId }) => {
    const job = await parol6JobRegistry.get(jobId);
    const evidencePackage = await evidencePackageStore.get(documentId);
    const canonicalSource = await sourceRegistry.get(sourceId);
    return { job, evidencePackage, canonicalSource };
  },
});

const extractPdfText = createDeerFlowGatewayPdfExtractor({
  gatewayUrl: process.env.DEERFLOW_GATEWAY_URL,
  internalToken: process.env.DEERFLOW_INTERNAL_AUTH_TOKEN,
  processCapabilitySecret: process.env.ROBOSCOPIA_PROCESS_CAPABILITY_SECRET,
  resolveJob: async jobId => parol6JobRegistry.getGatewayIdentity(jobId),
  assertProcess,
});
```

The resolver names in this example describe the required contracts; bind them to the concrete storage interfaces in the installed Roboscopia worker/VM runtime. The staging repository does not yet provide a verified, live Gateway-side implementation of all three lookups, so this factory is tested but **not wired to the production or Worker job ledger**. The pure Rights Decision Engine is now re-evaluated per call against freshly returned records; a resolver that returns cached JSON would not meet the contract. The capability is valid for at most 120 seconds and is additionally bound to the DeerFlow authenticated owner and deterministic thread. 

Manifest schema is now `2.1.0`; capability schema is `1.1.0`. Both identify the Rights Engine output as a `decisionId`, not a separate legal grant. 
