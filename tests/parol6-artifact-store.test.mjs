import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, symlink, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createParol6ArtifactStore } from "../scripts/parol6-artifact-store.mjs";

async function sandbox(t) {
  const root = await mkdtemp(path.join(tmpdir(), "parol6-artifacts-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("artifact store writes content-addressed JSON and reads it back with digest verification", async t => {
  const rootDir = await sandbox(t);
  const store = createParol6ArtifactStore({ rootDir });
  const value = { stage: "research", claims: [{ field: "payload", value: 42 }] };
  const saved = await store.put({ jobId: "job-001", step: "research", value });
  assert.equal(saved.created, true);
  assert.equal(saved.artifactRef.sha256, createHash("sha256").update(JSON.stringify(value)).digest("hex"));
  const loaded = await store.get({ jobId: "job-001", step: "research", artifactRef: saved.artifactRef });
  assert.deepEqual(loaded.value, value);
  assert.equal(loaded.bytes.length, saved.artifactRef.byteSize);
});

test("identical writes are idempotent and content conflicts are rejected", async t => {
  const store = createParol6ArtifactStore({ rootDir: await sandbox(t) });
  const value = { stage: "extraction", pages: 12 };
  const first = await store.put({ jobId: "job-002", step: "extraction", value });
  const second = await store.put({ jobId: "job-002", step: "extraction", value });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.deepEqual(second.artifactRef, first.artifactRef);
});

test("store rejects invalid identities, references, and oversized payloads", async t => {
  const store = createParol6ArtifactStore({ rootDir: await sandbox(t), maxBytes: 64 });
  await assert.rejects(store.put({ jobId: "../escape", step: "research", value: { ok: true } }),
    /PAROL6_ARTIFACT_IDENTITY_INVALID/);
  await assert.rejects(store.put({ jobId: "job-003", step: "unknown", value: { ok: true } }),
    /PAROL6_ARTIFACT_IDENTITY_INVALID/);
  await assert.rejects(store.put({ jobId: "job-003", step: "research", value: { text: "x".repeat(100) } }),
    /PAROL6_ARTIFACT_SIZE_LIMIT/);
  await assert.rejects(store.get({ jobId: "job-003", step: "research", artifactRef: {
    key: "parol6/job-003/research/../../escape.json", sha256: "a".repeat(64),
    contentType: "application/json", byteSize: 10,
  } }), /PAROL6_ARTIFACT_REFERENCE_INVALID/);
});

test("store refuses symlinked job directories", async t => {
  const rootDir = await sandbox(t);
  const outside = await mkdtemp(path.join(tmpdir(), "parol6-outside-"));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await mkdir(path.join(rootDir, "parol6"), { recursive: true });
  await symlink(outside, path.join(rootDir, "parol6", "job-004"));
  const store = createParol6ArtifactStore({ rootDir });
  await assert.rejects(store.put({ jobId: "job-004", step: "research", value: { safe: false } }),
    /PAROL6_ARTIFACT_PATH_NOT_DIRECTORY/);
  assert.deepEqual(await (await import("node:fs/promises")).readdir(outside), []);
});

test("store rejects tampered bytes and cross-job or cross-stage references", async t => {
  const rootDir = await sandbox(t);
  const store = createParol6ArtifactStore({ rootDir });
  const saved = await store.put({ jobId: "job-005", step: "evidence", value: { verified: false } });
  const target = path.join(rootDir, saved.artifactRef.key);
  await writeFile(target, Buffer.from('{"verified":true }'));
  await assert.rejects(store.get({ jobId: "job-005", step: "evidence", artifactRef: saved.artifactRef }),
    /PAROL6_ARTIFACT_(SIZE|DIGEST)_MISMATCH/);
  await assert.rejects(store.get({ jobId: "job-006", step: "evidence", artifactRef: saved.artifactRef }),
    /PAROL6_ARTIFACT_REFERENCE_INVALID/);
  await assert.rejects(store.get({ jobId: "job-005", step: "rights", artifactRef: saved.artifactRef }),
    /PAROL6_ARTIFACT_REFERENCE_INVALID/);
});
