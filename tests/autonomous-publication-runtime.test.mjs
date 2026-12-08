import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFileBackedPublicationRuntime } from "../scripts/autonomous-publication-runtime.mjs";
import { processPublicationCandidate } from "../scripts/autonomous-publication-controller.mjs";
import { REQUIRED_PUBLICATION_GATES } from "../scripts/publication-readiness-engine.mjs";

test("persists decisions and exceptions in separate verifiable private logs", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-runtime-"));
  try {
    const publicRoot = path.join(dir, "public");
    await mkdir(publicRoot, { recursive: true });
    const runtime = createFileBackedPublicationRuntime({
      publicRoot,
      auditPath: path.join(dir, "private", "audit.jsonl"),
      reviewQueuePath: path.join(dir, "private", "review.jsonl"),
      publish: async () => ({ success: true }),
    });
    const gates = Object.fromEntries(REQUIRED_PUBLICATION_GATES.map(name => [name, { status: "passed" }]));
    gates.facts = { status: "needs_verification", reasonCodes: ["EVIDENCE_PENDING"] };
    const result = await processPublicationCandidate({
      candidateId: "robot-review", gates, now: "2026-12-07T18:00:00.000Z", ...runtime,
    });
    assert.equal(result.decision, "QUARANTINED");
    const integrity = await runtime.verify();
    assert.equal(integrity.audit.valid, true);
    assert.equal(integrity.audit.entries, 1);
    assert.equal(integrity.quarantine.valid, true);
    assert.equal(integrity.quarantine.entries, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("requires isolated audit and review paths and a real publisher", () => {
  assert.throws(() => createFileBackedPublicationRuntime({ auditPath: "same", reviewQueuePath: "same", publicRoot: "public", publish: async () => ({ success: true }) }), /separate/);
  assert.throws(() => createFileBackedPublicationRuntime({ auditPath: "public/audit.jsonl", reviewQueuePath: "private/review.jsonl", publicRoot: "public", publish: async () => ({ success: true }) }), /outside publicRoot/);
  assert.throws(() => createFileBackedPublicationRuntime({ auditPath: "a", reviewQueuePath: "b", publicRoot: "public" }), /publish callback/);
});


test("rechecks real audit and review directory paths before writing", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-runtime-boundary-"));
  try {
    const publicRoot = path.join(dir, "public");
    const privateAlias = path.join(dir, "private-alias");
    await mkdir(publicRoot, { recursive: true });
    await symlink(publicRoot, privateAlias, "dir");
    const runtime = createFileBackedPublicationRuntime({
      publicRoot,
      auditPath: path.join(privateAlias, "audit.jsonl"),
      reviewQueuePath: path.join(dir, "private", "review.jsonl"),
      publish: async () => ({ success: true }),
    });
    await assert.rejects(runtime.recordAudit({
      schemaVersion: "1.0.0", candidateId: "robot-1", decisionId: "decision-1",
      decision: "BLOCKED", event: "decision", generatedAt: "2026-12-07T18:00:00.000Z",
    }), /PUBLICATION_PRIVATE_PATH_VIOLATION/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("lists legally cleared owner-review items and records decisions against exact queue entries", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-owner-review-"));
  try {
    const publicRoot = path.join(dir, "public");
    await mkdir(publicRoot, { recursive: true });
    let recheckRequest;
    const runtime = createFileBackedPublicationRuntime({
      publicRoot,
      auditPath: path.join(dir, "private", "audit.jsonl"),
      reviewQueuePath: path.join(dir, "private", "review.jsonl"),
      publish: async () => ({ success: true }),
      authorizeOwner: async ({ owner }) => owner === "site-owner",
      enqueueAutomatedRecheck: async request => { recheckRequest = request; return { queued: true }; },
    });
    const gates = Object.fromEntries(REQUIRED_PUBLICATION_GATES.map(name => [name, { status: "passed" }]));
    gates.facts = { status: "failed", reasonCodes: ["MODEL_IDENTITY_CONFLICT"] };
    const queued = await processPublicationCandidate({
      candidateId: "robot-owner-review", gates, now: "2026-12-08T12:00:00.000Z", ...runtime,
    });
    assert.equal(queued.releaseEligible, true);
    const items = await runtime.listQuarantineItems();
    assert.equal(items.length, 1);
    assert.equal(items[0].ownerReview.available, true);
    const decision = await runtime.decideQuarantinedCandidate({
      candidateId: "robot-owner-review", decisionId: queued.decisionId,
      action: "request_automated_recheck", owner: "site-owner",
      note: "Reassess the unresolved model identity.",
      now: "2026-12-08T12:01:00.000Z",
    });
    assert.equal(decision.recheckQueued, true);
    assert.equal(recheckRequest.publicationApproval, false);
    assert.equal((await runtime.listQuarantineItems())[0].ownerReview.resolved, true);
    await assert.rejects(runtime.decideQuarantinedCandidate({
      candidateId: "robot-owner-review", decisionId: queued.decisionId,
      action: "keep_quarantined", owner: "site-owner", note: "duplicate",
    }), /QUARANTINE_ALREADY_RESOLVED/);
    const integrity = await runtime.verify();
    assert.equal(integrity.quarantine.valid, true);
    assert.equal(integrity.quarantine.entries, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("runtime mirrors quarantined candidates to the configured remote store without losing local audit on sync failure", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-remote-quarantine-"));
  try {
    const publicRoot = path.join(dir, "public");
    await mkdir(publicRoot, { recursive: true });
    const runtime = createFileBackedPublicationRuntime({
      publicRoot,
      auditPath: path.join(dir, "private", "audit.jsonl"),
      reviewQueuePath: path.join(dir, "private", "review.jsonl"),
      publish: async () => ({ success: true }),
      syncQuarantine: async item => {
        assert.equal(item.candidateId, "robot-cloud-sync");
        throw new Error("network unavailable");
      },
    });
    const gates = Object.fromEntries(REQUIRED_PUBLICATION_GATES.map(name => [name, { status: "passed" }]));
    gates.facts = { status: "failed", reasonCodes: ["MODEL_IDENTITY_CONFLICT"] };
    const queued = await processPublicationCandidate({
      candidateId: "robot-cloud-sync", gates, now: "2026-12-08T12:00:00.000Z", ...runtime,
    });
    assert.equal(queued.decision, "QUARANTINED");
    const items = await runtime.listQuarantineItems();
    assert.equal(items.length, 1);
    assert.equal((await runtime.verify()).quarantine.valid, true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("runtime never offers owner controls for a rights-restricted quarantine entry", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-rights-restricted-"));
  try {
    const publicRoot = path.join(dir, "public");
    await mkdir(publicRoot, { recursive: true });
    const runtime = createFileBackedPublicationRuntime({
      publicRoot, auditPath: path.join(dir, "private", "audit.jsonl"),
      reviewQueuePath: path.join(dir, "private", "review.jsonl"),
      publish: async () => ({ success: true }),
      authorizeOwner: async () => true,
      enqueueAutomatedRecheck: async () => ({ queued: true }),
    });
    const gates = Object.fromEntries(REQUIRED_PUBLICATION_GATES.map(name => [name, { status: "passed" }]));
    gates.media_rights = { status: "failed", reasonCodes: ["RIGHTS_DENIED"] };
    const queued = await processPublicationCandidate({
      candidateId: "robot-rights-restricted", gates, now: "2026-12-08T12:00:00.000Z", ...runtime,
    });
    assert.equal(queued.releaseEligible, false);
    assert.equal((await runtime.listQuarantineItems())[0].ownerReview.available, false);
    await assert.rejects(runtime.decideQuarantinedCandidate({
      candidateId: "robot-rights-restricted", decisionId: queued.decisionId,
      action: "request_automated_recheck", owner: "owner", note: "retry",
    }), /OWNER_REVIEW_NOT_AVAILABLE/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
