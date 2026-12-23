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

## Current limitation

This is source-level integration code with injectable intake and extraction boundaries. The Node-side factory now requires a DeerFlow AIO sandbox-backed text extractor and will not silently fall back to executing Poppler in the Gateway process. That AIO adapter has not yet been implemented or bound to a live Gateway, and the system has not been installed in a dedicated Linux VM or run against the original PAROL6 PDF in this session. CI tests can verify the contracts and fail-closed behavior, but cannot substitute for that real-document pilot.
