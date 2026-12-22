import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { handleAuthorizedPdfIntakeQueue } from "../worker/authorized-pdf-intake-queue.mjs";
import { RoboscopiaSpiderLedgerDO } from "../adapters/roboscopia-spider-ledger-do.mjs";

const bytes = new TextEncoder().encode("%PDF-1.7\nfixture");
const digest = createHash("sha256").update(bytes).digest("hex");
const jobId = "123e4567-e89b-12d3-a456-426614174000";
const source = {
  id: "src-1234", url: "https://docs.example.test/manual", reviewStatus: "verified",
  authorityTier: "manufacturer_primary",
  rights: { processingPermitted: true, automatedAccessPermitted: true,
    reviewedBy: "fixture-reviewer", reviewedAt: "2026-12-01T00:00:00.000Z",
    basis: "Synthetic test grant only", redistributionPermitted: "unknown" },
};
const document = {
  id: "fixture-pdf", canonicalSourceId: source.id, documentType: "pdf",
  modelIds: ["fixture-model"], title: "Fixture manual", revision: "test",
  sourcePageUrl: "https://docs.example.test/manual",
  downloadUrl: "https://cdn.example.test/manual.pdf",
  officialHost: "example.test", deliveryHost: "cdn.example.test",
  rightsEvidence: {
    documentId: "fixture-pdf", documentUrl: "https://cdn.example.test/manual.pdf",
    documentSha256: digest, url: "https://docs.example.test/license",
    sha256: "b".repeat(64), locator: "Fixture permission record",
    evidenceKind: "test_fixture", licenseId: "CC-BY-4.0",
    permissions: { download: true, process: true },
  },
};
const sourceRegistry = {
  sources: [source],
  records: [{ id: "fixture-model", model: "FixtureBot", manufacturerId: "fixture-maker" }],
};
const documentRegistry = { sources: [document] };
const candidate = { url: document.downloadUrl, sourceId: source.id, robotsAllowed: true };
function rangeFetchFor(payload, etag = '"fixture-rev-1"', parserEtag = etag) {
  return async (_url, init = {}) => {
    const range = init.headers?.range;
    if (range) {
      const match = /^bytes=(\d+)-(\d+)$/.exec(range);
      assert.ok(match, "range request must be exact");
      const start = Number(match[1]), end = Number(match[2]);
      return new Response(payload.subarray(start, end + 1), { status: 206, headers: {
        "content-type": "application/pdf", "content-length": String(end - start + 1),
        "content-range": `bytes ${start}-${end}/${payload.length}`, etag,
      } });
    }
    assert.equal(new Headers(init.headers || {}).get("if-match"), etag,
      "bounded parser fetch must be pinned to the probed strong ETag");
    return new Response(payload, { status: 200, headers: {
      "content-type": "application/pdf", "content-length": String(payload.length), etag: parserEtag,
    } });
  };
}

class MemoryStorage {
  constructor() { this.values = new Map(); }
  async get(key) { return this.values.get(key); }
  async put(key, value) { this.values.set(key, structuredClone(value)); }
  async delete(key) { return this.values.delete(key); }
  async deleteAll() { this.values.clear(); }
  async setAlarm() {}
  async transaction(callback) {
    const snapshot = new Map(this.values);
    const txn = {
      get: async key => snapshot.get(key),
      put: async (key, value) => { snapshot.set(key, structuredClone(value)); },
      delete: async key => snapshot.delete(key),
    };
    const result = await callback(txn);
    this.values = snapshot;
    return result;
  }
}

test("Worker queue completes PDF intake through the real Durable Object ledger", async () => {
  const storage = new MemoryStorage();
  const durableObject = new RoboscopiaSpiderLedgerDO({ storage });
  const stub = {
    async fetch(url, init) {
      return durableObject.fetch(new Request(url, init));
    },
  };
  const nowMs = Date.now();
  const enqueue = await durableObject.fetch(new Request("https://ledger.internal/job/pdf-intake-enqueue", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jobId, sourceId: source.id, documentId: document.id,
      downloadUrl: document.downloadUrl, deliveryHost: document.deliveryHost, now: nowMs,
    }),
  }));
  assert.equal(enqueue.status, 200);
  const enqueueResult = await enqueue.json();
  assert.equal(enqueueResult.ok, true);
  assert.equal(enqueueResult.created, true);

  const env = { ROBO_SPIDER_LEDGER: {
    idFromName: value => value,
    get: value => { assert.equal(value, "job:" + jobId); return stub; },
  } };
  const message = {
    body: { schemaVersion: 1, kind: "authorized_pdf_intake", jobId, candidate },
    attempts: 1, acked: false, retried: false,
    ack() { this.acked = true; },
    retry() { this.retried = true; },
  };
  await handleAuthorizedPdfIntakeQueue({ messages: [message] }, {
    env, sourceRegistry, documentRegistry,
    fetchImpl: rangeFetchFor(bytes),
    parser: async () => ({ pages: [{ pageNumber: 1, text: "FixtureBot\nPayload: 5 kg" }], pageCount: 1 }),
    now: () => "2026-12-20T00:00:00.000Z",
  });

  assert.equal(message.acked, true);
  assert.equal(message.retried, false);
  const stored = await durableObject.fetch(new Request("https://ledger.internal/job/pdf-intake-get", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jobId }),
  }));
  const storedResult = await stored.json();
  assert.equal(storedResult.ok, true);
  assert.equal(storedResult.state.status, "completed", JSON.stringify(storedResult.state.result));
  assert.equal(storedResult.state.result.reportPersisted, true);
  assert.equal(storedResult.state.result.documentSha256, digest);
  assert.equal(storedResult.state.result.candidateCount, 1);
  assert.equal(storedResult.state.result.intelligenceBatchCount, 1);
  assert.equal(storedResult.report.documentSha256, digest);
  const manifestResponse = await durableObject.fetch(new Request("https://ledger.internal/job/pdf-integrity-manifest-get", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jobId }),
  }));
  const manifestResult = await manifestResponse.json();
  assert.equal(manifestResult.ok, true);
  assert.equal(manifestResult.manifest.sha256, digest);
  assert.equal(manifestResult.manifest.coverageComplete, true);
  assert.equal(manifestResult.manifest.totalBytes, bytes.length);
  assert.equal(manifestResult.manifest.rangeCount, 1);
  assert.equal(storedResult.report.candidates[0].evidenceLocator.page, 1);
  assert.equal(storedResult.report.candidates[0].reviewStatus, "extracted_unverified");
  assert.equal(storedResult.report.policy.factualVerification, false);
  assert.equal(storedResult.report.policy.catalogMutation, false);
  assert.equal(storedResult.report.policy.publication, false);

  const batchResponse = await durableObject.fetch(new Request("https://ledger.internal/job/pdf-intelligence-batches-get", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jobId }),
  }));
  const batchResult = await batchResponse.json();
  assert.equal(batchResult.ok, true);
  assert.equal(batchResult.batches.length, 1);
  assert.equal(batchResult.batches[0].batchId, "fixture-pdf:p1-1");
  assert.equal(batchResult.batches[0].sha256, digest);
  assert.equal(batchResult.batches[0].pages[0].text, "FixtureBot\nPayload: 5 kg");
  assert.equal(batchResult.batches[0].publication, false);

});


test("Worker queue rejects a representation change between Range hashing and bounded parsing", async () => {
  const storage = new MemoryStorage();
  const durableObject = new RoboscopiaSpiderLedgerDO({ storage });
  const stub = {
    async fetch(url, init) { return durableObject.fetch(new Request(url, init)); },
  };
  const changedJobId = "123e4567-e89b-12d3-a456-426614174001";
  const enqueue = await durableObject.fetch(new Request("https://ledger.internal/job/pdf-intake-enqueue", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jobId: changedJobId, sourceId: source.id, documentId: document.id,
      downloadUrl: document.downloadUrl, deliveryHost: document.deliveryHost, now: Date.now(),
    }),
  }));
  assert.equal(enqueue.status, 200);
  const env = { ROBO_SPIDER_LEDGER: {
    idFromName: value => value,
    get: value => { assert.equal(value, "job:" + changedJobId); return stub; },
  } };
  const message = {
    body: { schemaVersion: 1, kind: "authorized_pdf_intake", jobId: changedJobId, candidate },
    attempts: 1, acked: false, retried: false,
    ack() { this.acked = true; },
    retry() { this.retried = true; },
  };
  let parserCalls = 0;
  await handleAuthorizedPdfIntakeQueue({ messages: [message] }, {
    env, sourceRegistry, documentRegistry,
    fetchImpl: rangeFetchFor(bytes, '"fixture-rev-1"', '"fixture-rev-2"'),
    parser: async () => {
      parserCalls += 1;
      return { pages: [{ pageNumber: 1, text: "must not parse changed bytes" }], pageCount: 1 };
    },
  });
  assert.equal(message.acked, false);
  assert.equal(message.retried, true);
  assert.equal(parserCalls, 0);
  const manifestResponse = await durableObject.fetch(new Request("https://ledger.internal/job/pdf-integrity-manifest-get", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jobId: changedJobId }),
  }));
  const manifest = await manifestResponse.json();
  assert.equal(manifest.ok, true);
  assert.equal(manifest.manifest.sha256, digest);
  assert.equal(manifest.manifest.validator, '"fixture-rev-1"');
});


test("Worker queue parses a >4 MiB PDF through the hash-bound Range path without whole-file buffering", async () => {
  const largeBytes = new Uint8Array(4 * 1024 * 1024 + 131_072);
  largeBytes.set(new TextEncoder().encode("%PDF-1.7"));
  for (let i = 8; i < largeBytes.length; i += 1) largeBytes[i] = i % 251;
  const largeDigest = createHash("sha256").update(largeBytes).digest("hex");
  const largeDocument = {
    ...document,
    rightsEvidence: { ...document.rightsEvidence, documentSha256: largeDigest },
  };
  const largeRegistry = { sources: [largeDocument] };
  const largeJobId = "123e4567-e89b-12d3-a456-426614174002";
  const storage = new MemoryStorage();
  const durableObject = new RoboscopiaSpiderLedgerDO({ storage });
  const stub = { async fetch(url, init) { return durableObject.fetch(new Request(url, init)); } };
  const enqueue = await durableObject.fetch(new Request("https://ledger.internal/job/pdf-intake-enqueue", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jobId: largeJobId, sourceId: source.id, documentId: largeDocument.id,
      downloadUrl: largeDocument.downloadUrl, deliveryHost: largeDocument.deliveryHost, now: Date.now(),
    }),
  }));
  assert.equal(enqueue.status, 200);
  const env = { ROBO_SPIDER_LEDGER: {
    idFromName: value => value,
    get: value => { assert.equal(value, "job:" + largeJobId); return stub; },
  } };
  const message = {
    body: { schemaVersion: 1, kind: "authorized_pdf_intake", jobId: largeJobId, candidate },
    attempts: 1, acked: false, retried: false,
    ack() { this.acked = true; }, retry() { this.retried = true; },
  };
  let rangeParserCalls = 0;
  let wholeBufferParserCalls = 0;
  await handleAuthorizedPdfIntakeQueue({ messages: [message] }, {
    env, sourceRegistry, documentRegistry: largeRegistry,
    fetchImpl: rangeFetchFor(largeBytes),
    parser: async () => {
      wholeBufferParserCalls += 1;
      throw new Error("whole-buffer parser must not run for a large PDF");
    },
    rangeParser: async options => {
      rangeParserCalls += 1;
      assert.equal(options.totalBytes, largeBytes.length);
      assert.equal(options.maxPages, 10);
      assert.equal(options.etag, '"fixture-rev-1"');
      return {
        pageCount: 2,
        pages: [
          { pageNumber: 1, text: "FixtureBot model specifications" },
          { pageNumber: 2, text: "Payload: 5 kg" },
        ],
      };
    },
    now: () => "2026-12-22T00:00:00.000Z",
  });
  assert.equal(message.acked, true);
  assert.equal(message.retried, false);
  assert.equal(rangeParserCalls, 1);
  assert.equal(wholeBufferParserCalls, 0);

  const stored = await durableObject.fetch(new Request("https://ledger.internal/job/pdf-intake-get", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jobId: largeJobId }),
  }));
  const result = await stored.json();
  assert.equal(result.state.status, "completed");
  assert.equal(result.report.documentSha256, largeDigest);
  assert.equal(result.report.pageCount, 2);
  assert.equal(result.report.candidates[0].reviewStatus, "extracted_unverified");
  assert.equal(result.report.policy.factualVerification, false);
  assert.equal(result.report.policy.catalogMutation, false);
  assert.equal(result.report.policy.publication, false);

  const batchesResponse = await durableObject.fetch(new Request("https://ledger.internal/job/pdf-intelligence-batches-get", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jobId: largeJobId }),
  }));
  const batches = await batchesResponse.json();
  assert.equal(batches.batches.length, 1);
  assert.equal(batches.batches[0].sha256, largeDigest);
  assert.equal(batches.batches[0].pageEnd, 2);
});

test("Worker queue holds a large PDF above the ten-page intelligence cap", async () => {
  const largeBytes = new Uint8Array(4 * 1024 * 1024 + 16);
  largeBytes.set(new TextEncoder().encode("%PDF-1.7"));
  const largeDigest = createHash("sha256").update(largeBytes).digest("hex");
  const largeDocument = {
    ...document,
    rightsEvidence: { ...document.rightsEvidence, documentSha256: largeDigest },
  };
  const largeJobId = "123e4567-e89b-12d3-a456-426614174003";
  const storage = new MemoryStorage();
  const durableObject = new RoboscopiaSpiderLedgerDO({ storage });
  const stub = { async fetch(url, init) { return durableObject.fetch(new Request(url, init)); } };
  const enqueue = await durableObject.fetch(new Request("https://ledger.internal/job/pdf-intake-enqueue", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jobId: largeJobId, sourceId: source.id, documentId: largeDocument.id,
      downloadUrl: largeDocument.downloadUrl, deliveryHost: largeDocument.deliveryHost, now: Date.now(),
    }),
  }));
  assert.equal(enqueue.status, 200);
  const env = { ROBO_SPIDER_LEDGER: {
    idFromName: value => value,
    get: value => { assert.equal(value, "job:" + largeJobId); return stub; },
  } };
  const message = {
    body: { schemaVersion: 1, kind: "authorized_pdf_intake", jobId: largeJobId, candidate },
    attempts: 1, acked: false, retried: false,
    ack() { this.acked = true; }, retry() { this.retried = true; },
  };
  let wholeBufferParserCalls = 0;
  await handleAuthorizedPdfIntakeQueue({ messages: [message] }, {
    env, sourceRegistry, documentRegistry: { sources: [largeDocument] },
    fetchImpl: rangeFetchFor(largeBytes),
    rangeParser: async () => {
      const error = new Error("page cap");
      error.code = "PDF_PAGE_COUNT_OUT_OF_BOUNDS";
      throw error;
    },
    parser: async () => { wholeBufferParserCalls += 1; return { pages: [] }; },
  });
  assert.equal(message.acked, true);
  assert.equal(message.retried, false);
  assert.equal(wholeBufferParserCalls, 0);
  const stored = await durableObject.fetch(new Request("https://ledger.internal/job/pdf-intake-get", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jobId: largeJobId }),
  }));
  const result = await stored.json();
  assert.equal(result.state.status, "held");
  assert.deepEqual(result.state.result.reasonCodes, ["PDF_PAGE_COUNT_OUT_OF_BOUNDS"]);
  assert.equal(result.state.result.reportPersisted, false);
});
