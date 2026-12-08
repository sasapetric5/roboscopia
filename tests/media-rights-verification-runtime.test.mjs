import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runFileBackedMediaRightsVerification } from "../scripts/media-rights-verification-runtime.mjs";

const candidate = {
  id: "openverse:runtime-test", provider: "openverse", title: "Robot",
  sourceAssetUrl: "https://example.org/asset/runtime-test",
  reviewLane: "automated_verification", status: "automated_verification_pending",
  publicationEligible: false
};

test("runs metadata verification and persists a verifiable audit outside the public root", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-media-runtime-"));
  try {
    const publicRoot = path.join(dir, "public");
    const report = await runFileBackedMediaRightsVerification({
      queue: { modelId: "ur5e", items: [candidate] },
      publicRoot,
      auditPath: path.join(dir, "private", "media-rights.jsonl"),
      now: "2026-12-07T19:00:00.000Z",
      verify: async () => ({
        status: "METADATA_VERIFIED", reasonCodes: [],
        metadataEvidence: { metadataSha256: "a".repeat(64) },
        attribution: { creator: "Creator" },
        publicationEligible: false, catalogMutationAllowed: false
      })
    });
    assert.equal(report.processed, 1);
    assert.equal(report.auditPersistence.configured, true);
    assert.equal(report.auditPersistence.fileBacked, true);
    assert.equal(report.auditPersistence.persisted, 1);
    assert.equal(report.auditPersistence.integrity.valid, true);
    assert.equal(report.auditPersistence.integrity.entries, 1);
    assert.equal(report.publicationEligible, false);
    assert.equal(report.catalogMutationAllowed, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("rejects lexical and symlink-resolved audit paths inside the public root", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-media-boundary-"));
  try {
    const publicRoot = path.join(dir, "public");
    await mkdir(publicRoot, { recursive: true });
    await assert.rejects(runFileBackedMediaRightsVerification({
      queue: { items: [] }, publicRoot,
      auditPath: path.join(publicRoot, "media.jsonl")
    }), /outside publicRoot/);

    const alias = path.join(dir, "private-alias");
    await symlink(publicRoot, alias, "dir");
    await assert.rejects(runFileBackedMediaRightsVerification({
      queue: { items: [] }, publicRoot,
      auditPath: path.join(alias, "media.jsonl")
    }), /MEDIA_AUDIT_PRIVATE_PATH_VIOLATION/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("does not follow a symbolic-link audit file", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-media-file-link-"));
  try {
    const publicRoot = path.join(dir, "public");
    const privateDir = path.join(dir, "private");
    await mkdir(publicRoot, { recursive: true });
    await mkdir(privateDir, { recursive: true });
    const target = path.join(privateDir, "target.jsonl");
    const auditPath = path.join(privateDir, "audit.jsonl");
    await symlink(target, auditPath, "file");
    await assert.rejects(runFileBackedMediaRightsVerification({
      queue: { items: [] }, publicRoot, auditPath
    }), /symbolic link/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test("detects tampering with a persisted media rights audit record", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-media-audit-tamper-"));
  try {
    const publicRoot = path.join(dir, "public");
    const auditPath = path.join(dir, "private", "media.jsonl");
    await mkdir(publicRoot, { recursive: true });
    const report = await runFileBackedMediaRightsVerification({
      queue: { items: [candidate] }, publicRoot, auditPath,
      now: "2026-12-08T05:00:00.000Z",
      verify: async () => ({
        status: "METADATA_VERIFIED", reasonCodes: [],
        metadataEvidence: { metadataSha256: "b".repeat(64), title: "Robot", creator: "Creator" },
        attribution: { creator: "Creator" }, publicationEligible: false
      })
    });
    assert.equal(report.auditPersistence.integrity.valid, true);
    const original = await readFile(auditPath, "utf8");
    await writeFile(auditPath, original.replace('"creator":"Creator"', '"creator":"Changed Creator"'));
    const { verifyPublicationAuditLog } = await import("../scripts/publication-audit-store.mjs");
    const integrity = await verifyPublicationAuditLog(auditPath);
    assert.equal(integrity.valid, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
