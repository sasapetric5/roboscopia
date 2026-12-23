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
});
```

The factory binds `createParol6LocalPdfExecutor` directly to the fixed PAROL6 stage handlers. It accepts either a trusted `intakeStore` or an `intakeRoot` from which it creates the built-in read-only private intake store. Do not supply both. The built-in layout is `<intakeRoot>/<jobId>/<registered localFileName>`; root and job directories must be private (`0700`) and the PDF must be a single-link regular file with mode `0600`.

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

## Current limitation

This is source-level Node/Linux integration code with injectable intake and extraction boundaries. It has not been installed in a dedicated Linux VM, connected to a live DeerFlow Gateway, or run against the original PAROL6 PDF in this session. CI tests can verify the contracts and fail-closed behavior, but cannot substitute for that real-document pilot.
