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
    assert.equal(result.decision, "HUMAN_REVIEW");
    const integrity = await runtime.verify();
    assert.equal(integrity.audit.valid, true);
    assert.equal(integrity.audit.entries, 1);
    assert.equal(integrity.reviewQueue.valid, true);
    assert.equal(integrity.reviewQueue.entries, 1);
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
