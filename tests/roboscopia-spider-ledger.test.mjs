import test from "node:test";
import assert from "node:assert/strict";
import { RoboscopiaSpiderLedgerDO } from "../adapters/roboscopia-spider-ledger-do.mjs";

const jobId = "123e4567-e89b-42d3-a456-426614174000";
const jobId2 = "123e4567-e89b-42d3-a456-426614174001";
const now = Date.now();

function storage() {
  const values = new Map();
  return {
    values,
    async get(key) { return values.get(key); },
    async transaction(fn) {
      const staged = new Map(values);
      const result = await fn({
        async get(key) { return staged.get(key); },
        async put(key, value) { staged.set(key, structuredClone(value)); },
      });
      values.clear();
      for (const [key, value] of staged) values.set(key, value);
      return result;
    },
    async setAlarm(value) { this.alarmAt = value; },
    async deleteAll() { values.clear(); },
  };
}

function call(ledger, path, body) {
  return ledger.fetch(new Request("https://roboscopia-ledger.internal" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  })).then(async response => ({ status: response.status, ...(await response.json()) }));
}

test("job claim is idempotent and rejects changed payload for the same ID", async () => {
  const store = storage();
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: store });
  const job = { jobId, url: "https://docs.example.com/spec.pdf", pageLimit: 10, depth: 1, now };
  const first = await call(ledger, "/job/claim", job);
  const duplicate = await call(ledger, "/job/claim", job);
  const conflict = await call(ledger, "/job/claim", { ...job, url: "https://other.example.com/" });
  assert.equal(first.created, true);
  assert.equal(first.state.status, "queued");
  assert.equal(duplicate.duplicate, true);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflict, true);
});

test("ledger rejects stale timestamps without mutating job state", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  await call(ledger, "/job/claim", {
    jobId, url: "https://docs.example.com/", pageLimit: 5, depth: 1, now,
  });

  const staleEnqueue = await call(ledger, "/job/mark-enqueued", {
    jobId, now: now - 1,
  });
  const staleTransition = await call(ledger, "/job/transition", {
    jobId, status: "starting", now: now - 1,
  });
  const staleDeadLetter = await call(ledger, "/job/dead-letter", {
    jobId, attempts: 5, errorCode: "QUEUE_RETRY_LIMIT_EXCEEDED", now: now - 1,
  });

  assert.equal(staleEnqueue.code, "STALE_LEDGER_TIMESTAMP");
  assert.equal(staleTransition.code, "STALE_LEDGER_TIMESTAMP");
  assert.equal(staleDeadLetter.code, "STALE_LEDGER_TIMESTAMP");
  const current = await call(ledger, "/job/get", { jobId });
  assert.equal(current.state.status, "queued");
  assert.equal(current.state.queueEnqueued, false);
  assert.equal(current.state.updatedAt, now);
});

test("job state transitions are constrained and terminal states cannot restart", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  const job = { jobId, url: "https://docs.example.com/", pageLimit: 5, depth: 1, now };
  await call(ledger, "/job/claim", job);
  const start = await call(ledger, "/job/transition", { jobId, status: "starting", now: now + 1 });
  const running = await call(ledger, "/job/transition", {
    jobId, status: "running", providerId: "browser-run", providerJobId: "crawl_job_12345678", now: now + 2,
  });
  const completed = await call(ledger, "/job/transition", { jobId, status: "completed", resultCount: 2, now: now + 3 });
  const restart = await call(ledger, "/job/transition", { jobId, status: "starting", now: now + 4 });
  assert.equal(start.ok, true);
  assert.equal(running.ok, true);
  assert.equal(completed.state.status, "completed");
  assert.equal(restart.status, 409);
  assert.equal(restart.code, "INVALID_JOB_TRANSITION");
});

test("failed jobs require a safe error code and start_unknown is terminal", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  await call(ledger, "/job/claim", { jobId, url: "https://docs.example.com/", pageLimit: 1, depth: 0, now });
  await call(ledger, "/job/transition", { jobId, status: "starting", now: now + 1 });
  const unknown = await call(ledger, "/job/transition", { jobId, status: "start_unknown", errorCode: "NETWORK_AMBIGUOUS", now: now + 2 });
  const retry = await call(ledger, "/job/transition", { jobId, status: "starting", now: now + 3 });
  assert.equal(unknown.ok, true);
  assert.equal(retry.status, 409);
});

test("provider quotas are independent, atomic and idempotent per UTC day", async () => {
  const ledgerA = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  const ledgerB = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  const base = { date: "2026-12-05", dailyLimit: 1, now };
  const first = await call(ledgerA, "/quota/claim", { ...base, providerId: "browser-run", jobId });
  const duplicate = await call(ledgerA, "/quota/claim", { ...base, providerId: "browser-run", jobId });
  const exhausted = await call(ledgerA, "/quota/claim", { ...base, providerId: "browser-run", jobId: jobId2 });
  const independent = await call(ledgerB, "/quota/claim", { ...base, providerId: "crawl4ai", jobId: jobId2 });
  assert.equal(first.allowed, true);
  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(exhausted.allowed, false);
  assert.equal(independent.allowed, true);
});

test("rejects invalid dates, limits, identifiers and oversized payloads", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  const badDate = await call(ledger, "/quota/claim", {
    providerId: "browser-run", date: "2026-02-30", jobId, dailyLimit: 5, now,
  });
  const badLimit = await call(ledger, "/quota/claim", {
    providerId: "browser-run", date: "2026-12-05", jobId, dailyLimit: 0, now,
  });
  const badId = await call(ledger, "/job/claim", {
    jobId: "bad", url: "https://docs.example.com/", pageLimit: 1, depth: 0, now,
  });
  const huge = await ledger.fetch(new Request("https://ledger.internal/job/get", {
    method: "POST", body: JSON.stringify({ jobId, padding: "x".repeat(65_000) }),
  }));
  assert.equal(badDate.code, "INVALID_QUOTA_REQUEST");
  assert.equal(badLimit.code, "INVALID_QUOTA_REQUEST");
  assert.equal(badId.code, "INVALID_JOB");
  assert.equal(huge.status, 413);
});


test("dead-letter records bounded retry metadata and preserves ambiguous starts", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  await call(ledger, "/job/claim", {
    jobId, url: "https://docs.example.com/", pageLimit: 5, depth: 1, now,
  });
  const dead = await call(ledger, "/job/dead-letter", {
    jobId, attempts: 5, errorCode: "QUEUE_RETRY_LIMIT_EXCEEDED", now: now + 1,
  });
  assert.equal(dead.ok, true);
  assert.equal(dead.state.status, "dead_letter");
  assert.equal(dead.state.deadLetter.attempts, 5);
  const duplicate = await call(ledger, "/job/dead-letter", {
    jobId, attempts: 5, errorCode: "QUEUE_RETRY_LIMIT_EXCEEDED", now: now + 2,
  });
  assert.equal(duplicate.duplicate, true);

  // Durable Object identity is one job per instance; model the second job with
  // its own isolated storage namespace, matching the production job:<UUID> IDs.
  const secondLedger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  const second = await call(secondLedger, "/job/claim", {
    jobId: jobId2, url: "https://docs.example.com/other", pageLimit: 5, depth: 1, now,
  });
  assert.equal(second.ok, true);
  await call(secondLedger, "/job/transition", {
    jobId: jobId2, status: "starting", now: now + 1,
  });
  const ambiguous = await call(secondLedger, "/job/dead-letter", {
    jobId: jobId2, attempts: 5, errorCode: "QUEUE_RETRY_LIMIT_EXCEEDED", now: now + 2,
  });
  assert.equal(ambiguous.state.status, "start_unknown");
  assert.equal(ambiguous.state.deadLetter.statusAtReceipt, "starting");
});

test("dead-letter endpoint rejects malformed retry metadata", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  const invalid = await call(ledger, "/job/dead-letter", {
    jobId, attempts: 0, errorCode: "QUEUE_RETRY_LIMIT_EXCEEDED", now,
  });
  assert.equal(invalid.code, "INVALID_DEAD_LETTER");
});

test("discovery leases prevent concurrent work, reclaim expired claims and fence stale results", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  await call(ledger, "/job/claim", {
    jobId, url: "https://docs.example.com/", pageLimit: 5, depth: 1, now,
  });

  const first = await call(ledger, "/job/discovery-claim", { jobId, now: now + 1 });
  assert.equal(first.claimed, true);
  assert.equal(first.claimVersion, 1);
  assert.equal(first.state.status, "starting");

  const concurrent = await call(ledger, "/job/discovery-claim", { jobId, now: now + 2 });
  assert.equal(concurrent.claimed, false);
  assert.equal(concurrent.terminal, false);
  assert.ok(concurrent.retryAfterSeconds > 0);

  const reclaimed = await call(ledger, "/job/discovery-claim", { jobId, now: first.leaseUntil + 1 });
  assert.equal(reclaimed.claimed, true);
  assert.equal(reclaimed.claimVersion, 2);

  const staleResult = await call(ledger, "/job/discovery-result", {
    jobId, claimVersion: 1, now: first.leaseUntil + 2,
    result: { jobId, status: "completed", counts: { pagesFetched: 1 } },
  });
  assert.equal(staleResult.status, 409);
  assert.equal(staleResult.code, "DISCOVERY_LEASE_LOST");

  const accepted = await call(ledger, "/job/discovery-result", {
    jobId, claimVersion: 2, now: first.leaseUntil + 3,
    result: { jobId, status: "completed", counts: { pagesFetched: 2 } },
  });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.state.status, "completed");
  assert.equal(accepted.state.leaseUntil, null);

  const terminalDuplicate = await call(ledger, "/job/discovery-claim", {
    jobId, now: first.leaseUntil + 4,
  });
  assert.equal(terminalDuplicate.claimed, false);
  assert.equal(terminalDuplicate.terminal, true);
});


const pdfJob = {
  jobId: "123e4567-e89b-42d3-a456-426614174099",
  sourceId: "src-1234",
  documentId: "doc-example-01",
  downloadUrl: "https://cdn.example.com/manual.pdf",
  deliveryHost: "cdn.example.com",
  now,
};
const pdfSummary = (overrides = {}) => ({
  schemaVersion: 1,
  jobId: pdfJob.jobId,
  status: "completed",
  sourceId: pdfJob.sourceId,
  documentId: pdfJob.documentId,
  modelId: "model-1",
  documentSha256: "a".repeat(64),
  candidateCount: 4,
  intelligenceBatchCount: 1,
  reasonCodes: [],
  generatedAt: new Date(now + 10).toISOString(),
  reportPersisted: true,
  publication: false,
  catalogMutation: false,
  factualVerification: false,
  ...overrides,
});

test("PDF intake enqueue is idempotent and binds immutable source/document/download identity", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  const first = await call(ledger, "/job/pdf-intake-enqueue", pdfJob);
  const duplicate = await call(ledger, "/job/pdf-intake-enqueue", pdfJob);
  const conflict = await call(ledger, "/job/pdf-intake-enqueue", { ...pdfJob, documentId: "doc-other-02" });
  const wrongHost = await call(ledger, "/job/pdf-intake-enqueue", { ...pdfJob, deliveryHost: "other.example.com" });
  assert.equal(first.created, true);
  assert.equal(first.state.status, "queued");
  assert.equal(duplicate.duplicate, true);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.conflict, true);
  assert.equal(wrongHost.code, "INVALID_PDF_INTAKE_JOB");
});

test("PDF intake claim leases prevent concurrent work and fence expired workers", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  await call(ledger, "/job/pdf-intake-enqueue", pdfJob);
  const first = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: now + 1 });
  const concurrent = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: now + 2 });
  const reclaimed = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: first.leaseUntil + 1 });
  assert.equal(first.claimed, true);
  assert.equal(first.claimVersion, 1);
  assert.equal(concurrent.claimed, false);
  assert.equal(concurrent.terminal, false);
  assert.equal(reclaimed.claimed, true);
  assert.equal(reclaimed.claimVersion, 2);
  const stale = await call(ledger, "/job/pdf-intake-result", {
    jobId: pdfJob.jobId, claimVersion: 1, now: first.leaseUntil + 2, summary: pdfSummary(),
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.code, "PDF_INTAKE_LEASE_LOST");
});

test("PDF intake terminal result is identity-bound, idempotent and cannot publish or approve facts", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  await call(ledger, "/job/pdf-intake-enqueue", pdfJob);
  const claim = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: now + 1 });
  const body = { jobId: pdfJob.jobId, claimVersion: claim.claimVersion, now: now + 2, summary: pdfSummary() };
  const accepted = await call(ledger, "/job/pdf-intake-result", body);
  const duplicate = await call(ledger, "/job/pdf-intake-result", { ...body, now: now + 3 });
  const terminalClaim = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: now + 4 });
  const stored = await call(ledger, "/job/pdf-intake-get", { jobId: pdfJob.jobId });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.state.status, "completed");
  assert.equal(duplicate.duplicate, true);
  assert.equal(terminalClaim.terminal, true);
  assert.equal(stored.state.result.documentSha256, "a".repeat(64));
  assert.equal(stored.state.result.publication, false);
});

test("PDF intake rejects unpersisted quarantine, identity mismatch and publication flags", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  await call(ledger, "/job/pdf-intake-enqueue", pdfJob);
  const claim = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: now + 1 });
  const unpersisted = await call(ledger, "/job/pdf-intake-result", {
    jobId: pdfJob.jobId, claimVersion: claim.claimVersion, now: now + 2,
    summary: pdfSummary({ status: "quarantined", reportPersisted: false }),
  });
  const wrongIdentity = await call(ledger, "/job/pdf-intake-result", {
    jobId: pdfJob.jobId, claimVersion: claim.claimVersion, now: now + 2,
    summary: pdfSummary({ documentId: "doc-other-02" }),
  });
  const publish = await call(ledger, "/job/pdf-intake-result", {
    jobId: pdfJob.jobId, claimVersion: claim.claimVersion, now: now + 2,
    summary: pdfSummary({ publication: true }),
  });
  assert.equal(unpersisted.code, "INVALID_PDF_INTAKE_SUMMARY");
  assert.equal(wrongIdentity.code, "PDF_INTAKE_IDENTITY_MISMATCH");
  assert.equal(publish.code, "INVALID_PDF_INTAKE_SUMMARY");
});

test("held PDF intake result can be recorded without claiming a factual or rights approval", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  await call(ledger, "/job/pdf-intake-enqueue", pdfJob);
  const claim = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: now + 1 });
  const held = await call(ledger, "/job/pdf-intake-result", {
    jobId: pdfJob.jobId, claimVersion: claim.claimVersion, now: now + 2,
    summary: pdfSummary({ status: "held", reportPersisted: false, documentSha256: null,
      reasonCodes: ["DOWNLOAD_RIGHTS_MISSING"] }),
  });
  assert.equal(held.ok, true);
  assert.equal(held.state.status, "held");
  assert.equal(held.state.result.publication, false);
  assert.equal(held.state.result.factualVerification, false);
});


function pdfIntegrityManifest(overrides = {}) {
  return {
    schemaVersion: 1,
    jobId: pdfJob.jobId,
    claimVersion: 1,
    sourceId: pdfJob.sourceId,
    documentId: pdfJob.documentId,
    sourceUrl: pdfJob.downloadUrl,
    sourceHost: pdfJob.deliveryHost,
    totalBytes: 8192,
    validatorType: "etag",
    validator: '"rev-1"',
    sha256: "b".repeat(64),
    rangeCount: 1,
    coverageStart: 0,
    coverageEnd: 8191,
    coveredBytes: 8192,
    coverageComplete: true,
    status: "complete",
    verifiedAt: now + 2,
    ...overrides,
  };
}

test("PDF integrity manifest is lease-bound, immutable, idempotent and privately readable", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  await call(ledger, "/job/pdf-intake-enqueue", pdfJob);
  const claim = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: now + 1 });
  const body = {
    jobId: pdfJob.jobId, claimVersion: claim.claimVersion,
    manifest: pdfIntegrityManifest(),
  };
  const first = await call(ledger, "/job/pdf-integrity-manifest", body);
  const duplicate = await call(ledger, "/job/pdf-integrity-manifest", body);
  const read = await call(ledger, "/job/pdf-integrity-manifest-get", { jobId: pdfJob.jobId });
  const conflict = await call(ledger, "/job/pdf-integrity-manifest", {
    ...body, manifest: pdfIntegrityManifest({ sha256: "c".repeat(64) }),
  });
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, false);
  assert.equal(first.manifest.status, "complete");
  assert.equal(duplicate.duplicate, true);
  assert.equal(read.manifest.sha256, "b".repeat(64));
  assert.equal(conflict.status, 409);
  assert.equal(conflict.code, "PDF_INTEGRITY_MANIFEST_CONFLICT");
});

test("PDF integrity manifest rejects incomplete coverage and source identity mismatch", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  await call(ledger, "/job/pdf-intake-enqueue", pdfJob);
  const claim = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: now + 1 });
  const base = { jobId: pdfJob.jobId, claimVersion: claim.claimVersion };
  const incomplete = await call(ledger, "/job/pdf-integrity-manifest", {
    ...base, manifest: pdfIntegrityManifest({ coverageComplete: false }),
  });
  const wrongSource = await call(ledger, "/job/pdf-integrity-manifest", {
    ...base, manifest: pdfIntegrityManifest({ sourceUrl: "https://cdn.example.com/other.pdf" }),
  });
  const wrongHost = await call(ledger, "/job/pdf-integrity-manifest", {
    ...base, manifest: pdfIntegrityManifest({ sourceHost: "other.example.com" }),
  });
  assert.equal(incomplete.code, "INVALID_PDF_INTEGRITY_MANIFEST");
  assert.equal(wrongSource.status, 409);
  assert.equal(wrongSource.code, "PDF_INTEGRITY_MANIFEST_IDENTITY_MISMATCH");
  assert.equal(wrongHost.status, 400);
  assert.equal(wrongHost.code, "INVALID_PDF_INTEGRITY_MANIFEST");
});

test("PDF integrity manifest rejects stale lease versions and malformed digests", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  await call(ledger, "/job/pdf-intake-enqueue", pdfJob);
  const first = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: now + 1 });
  const malformed = await call(ledger, "/job/pdf-integrity-manifest", {
    jobId: pdfJob.jobId, claimVersion: first.claimVersion,
    manifest: pdfIntegrityManifest({ sha256: "not-a-digest" }),
  });
  const reclaimed = await call(ledger, "/job/pdf-intake-claim", {
    jobId: pdfJob.jobId, now: first.leaseUntil + 1,
  });
  const stale = await call(ledger, "/job/pdf-integrity-manifest", {
    jobId: pdfJob.jobId, claimVersion: first.claimVersion,
    manifest: pdfIntegrityManifest({ verifiedAt: first.leaseUntil + 2 }),
  });
  assert.equal(malformed.code, "INVALID_PDF_INTEGRITY_MANIFEST");
  assert.equal(reclaimed.claimVersion, 2);
  assert.equal(stale.status, 409);
  assert.equal(stale.code, "PDF_INTAKE_LEASE_LOST");
});

test("PDF intelligence batch rejects writes after the active claim lease expires", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  const expiredAt = Date.now() - 3 * 60 * 1000;
  await call(ledger, "/job/pdf-intake-enqueue", { ...pdfJob, now: expiredAt });
  const claim = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: expiredAt });
  const batch = {
    schemaVersion: 1, batchId: pdfJob.documentId + ":p1-1", jobId: pdfJob.jobId,
    sourceId: pdfJob.sourceId, documentId: pdfJob.documentId, sha256: "d".repeat(64),
    pageStart: 1, pageEnd: 1, pages: [{ pageNumber: 1, text: "Synthetic page text" }],
    charCount: 19, factualVerification: false, catalogMutation: false, publication: false,
  };
  const rejected = await call(ledger, "/job/pdf-intelligence-batch", {
    jobId: pdfJob.jobId, claimVersion: claim.claimVersion, batch,
  });
  assert.equal(claim.claimed, true);
  assert.equal(rejected.status, 409);
  assert.equal(rejected.code, "PDF_INTAKE_LEASE_LOST");
});

test("PDF integrity manifest rejects an expired lease even with an in-range caller timestamp", async () => {
  const ledger = new RoboscopiaSpiderLedgerDO({ storage: storage() });
  const expiredAt = Date.now() - 3 * 60 * 1000;
  await call(ledger, "/job/pdf-intake-enqueue", { ...pdfJob, now: expiredAt });
  const claim = await call(ledger, "/job/pdf-intake-claim", { jobId: pdfJob.jobId, now: expiredAt });
  const manifest = pdfIntegrityManifest({ verifiedAt: expiredAt + 1 });
  const rejected = await call(ledger, "/job/pdf-integrity-manifest", {
    jobId: pdfJob.jobId, claimVersion: claim.claimVersion, manifest,
  });
  assert.equal(claim.claimed, true);
  assert.equal(manifest.verifiedAt < claim.leaseUntil, true);
  assert.equal(rejected.status, 409);
  assert.equal(rejected.code, "PDF_INTAKE_LEASE_LOST");
});
