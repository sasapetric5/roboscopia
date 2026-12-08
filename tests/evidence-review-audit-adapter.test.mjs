import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEvidenceReviewAuditAdapter } from "../adapters/evidence-review-audit-adapter.mjs";
import { createPublicationAuditStore, verifyPublicationAuditLog } from "../scripts/publication-audit-store.mjs";

const item = () => ({
  matchId: "a".repeat(24), claimId: "claim-spot-speed", candidateId: "candidate-spot-speed",
  status: "open", reviewRequired: true, catalogMutationAllowed: false,
  matchStatus: "value_match_unverified", field: "speed",
  reason: "Values match but remain unverified.", priority: "medium",
  document: { documentId: "spot-manual", revision: "Rev B", sha256: "b".repeat(64) },
});
const now = "2026-12-08T14:00:00.000Z";

test("records a review enqueue as a durable append-only audit event", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-review-audit-"));
  try {
    const filePath = path.join(dir, "private", "review.jsonl");
    const recordAudit = createPublicationAuditStore({ filePath });
    const adapter = createEvidenceReviewAuditAdapter({ recordAudit });
    const result = await adapter.recordEnqueued(item(), { generatedAt: now });
    assert.equal(result.appended, true);
    const verified = await verifyPublicationAuditLog(filePath);
    assert.equal(verified.valid, true);
    assert.equal(verified.entries, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("records an explicit human resolution without granting publication permission", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-review-audit-"));
  try {
    const filePath = path.join(dir, "review.jsonl");
    const recordAudit = createPublicationAuditStore({ filePath });
    const adapter = createEvidenceReviewAuditAdapter({ recordAudit });
    const queued = item();
    await adapter.recordEnqueued(queued, { generatedAt: now });
    const resolved = {
      ...queued,
      status: "resolved",
      humanReview: {
        outcome: "partially_supported",
        evidenceLocator: "Manual Rev B, page 4, speed row",
        note: "Reviewed model identity, source and value.",
        reviewer: "reviewer",
        reviewedAt: now,
      },
    };
    const result = await adapter.recordResolved(resolved, { generatedAt: now });
    assert.equal(result.appended, true);
    const verified = await verifyPublicationAuditLog(filePath);
    assert.equal(verified.valid, true);
    assert.equal(verified.entries, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("rejects unresolved, incomplete and unsafe queue transitions", async () => {
  const events = [];
  const adapter = createEvidenceReviewAuditAdapter({ recordAudit: async event => events.push(event) });
  await assert.rejects(adapter.recordEnqueued({ ...item(), status: "resolved" }, { generatedAt: now }), /only an open/);
  await assert.rejects(adapter.recordResolved(item(), { generatedAt: now }), /valid explicit human resolution/);
  await assert.rejects(adapter.recordEnqueued(item(), { generatedAt: "invalid" }), /valid ISO timestamp/);
  assert.equal(events.length, 0);
});

test("uses a stable safe audit identity when source identifiers are not filesystem-safe", async () => {
  const events = [];
  const adapter = createEvidenceReviewAuditAdapter({ recordAudit: async event => events.push(event) });
  const unsafe = { ...item(), candidateId: "unsafe candidate / 1" };
  await adapter.recordEnqueued(unsafe, { generatedAt: now });
  assert.match(events[0].candidateId, /^claim-[a-f0-9]{24}$/);
  assert.match(events[0].decisionId, /^review-[a-f0-9]{24}$/);
});
