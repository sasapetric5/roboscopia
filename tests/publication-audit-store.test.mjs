import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPublicationAuditStore, verifyPublicationAuditLog } from "../scripts/publication-audit-store.mjs";

const event = (type = "decision") => ({
  schemaVersion: "1.0.0", candidateId: "robot-spot", decisionId: "decision-123",
  decision: "AUTO_PUBLISH", event: type, generatedAt: "2026-12-07T18:00:00.000Z",
});

test("appends durable hash-chained events and verifies the complete log", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-audit-"));
  try {
    const filePath = path.join(dir, "private", "publication.jsonl");
    const record = createPublicationAuditStore({ filePath });
    const first = await record(event("decision"));
    const second = await record(event("published"));
    assert.equal(first.appended, true);
    assert.equal(second.sequence, 2);
    const verified = await verifyPublicationAuditLog(filePath);
    assert.equal(verified.valid, true);
    assert.equal(verified.entries, 2);
    assert.match(verified.headHash, /^[a-f0-9]{64}$/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("is idempotent for identical decision event and rejects conflicting replay", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-audit-"));
  try {
    const filePath = path.join(dir, "audit.jsonl");
    const record = createPublicationAuditStore({ filePath });
    assert.equal((await record(event())).appended, true);
    assert.equal((await record(event())).idempotent, true);
    await assert.rejects(record({ ...event(), decision: "BLOCKED" }), /idempotency conflict/);
    assert.equal((await verifyPublicationAuditLog(filePath)).entries, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("detects tampering and rejects invalid events", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-audit-"));
  try {
    const filePath = path.join(dir, "audit.jsonl");
    const record = createPublicationAuditStore({ filePath });
    await record(event());
    const content = await readFile(filePath, "utf8");
    await writeFile(filePath, content.replace("AUTO_PUBLISH", "BLOCKED"));
    assert.equal((await verifyPublicationAuditLog(filePath)).valid, false);
    await assert.rejects(record({ ...event(), event: "unknown" }), /not allowed/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("returns a clean genesis state for a not-yet-created audit log", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-audit-"));
  try {
    const result = await verifyPublicationAuditLog(path.join(dir, "missing.jsonl"));
    assert.deepEqual(result, { valid: true, entries: 0, headHash: "0".repeat(64) });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("accepts media rights audit events in the same append-only hash chain", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-audit-"));
  try {
    const filePath = path.join(dir, "media.jsonl");
    const record = createPublicationAuditStore({ filePath });
    const mediaEvent = { ...event("media_rights_verified"), candidateId:"media-abc", decisionId:"media-rights-abc", mediaCandidateId:"openverse:123", decision:"metadata_verified_scope_checks_pending" };
    const saved = await record(mediaEvent);
    assert.equal(saved.appended, true);
    assert.equal((await verifyPublicationAuditLog(filePath)).entries, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
