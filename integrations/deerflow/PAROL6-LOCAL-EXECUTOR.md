# PAROL6 local PDF executor

The staging adapter in `parol6-local-pdf-executor.mjs` is the Node/Linux boundary expected by the fixed five-stage handler factory.

## Binding

Create the executor inside the dedicated, single-tenant Linux VM and pass it as `extractAndAcquire` to `createParol6StageHandlers`:

```js
const extractAndAcquire = createParol6LocalPdfExecutor({
  evidencePackage,
  db,
  canonicalSource,
  intakeStore,
});

const handlers = createParol6StageHandlers({
  evidencePackage,
  db,
  canonicalSource,
  artifactStore,
  extractAndAcquire,
});
```

The `intakeStore` is a trusted VM-local dependency and must implement only:

```js
readLocalPdf({ jobId, sourceId, signal }) -> Promise<{ bytes: Uint8Array, fileName: string }>
```

It must resolve the already-held user-supplied file from a private, job-scoped intake directory. It must not fetch a URL, accept a path from a queue message, or expose arbitrary filesystem reads. The returned filename must exactly match the registered Evidence Package filename.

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

## Current limitation

This is source-level Node/Linux integration code with injectable intake and extraction boundaries. It has not been installed in a dedicated Linux VM, connected to a live DeerFlow Gateway, or run against the original PAROL6 PDF in this session. CI tests can verify the contracts and fail-closed behavior, but cannot substitute for that real-document pilot.
