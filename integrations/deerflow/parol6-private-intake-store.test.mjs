import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, chmod, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import evidencePackage from "../../data/evidence-packages/source-robotics-parol6-release1-2026-a.json" with { type: "json" };
import { createParol6PrivateIntakeStore } from "./parol6-private-intake-store.mjs";

const bytes = Buffer.from("%PDF-1.7\nprivate-test-copy\n", "utf8");

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "parol6-intake-"));
  await chmod(root, 0o700);
  const jobId = "job-private-intake";
  const jobDir = path.join(root, jobId);
  await mkdir(jobDir, { mode: 0o700 });
  const filePath = path.join(jobDir, evidencePackage.document.localFileName);
  await writeFile(filePath, bytes, { mode: 0o600, flag: "wx" });
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, jobId, jobDir, filePath };
}

test("private intake store reads only the registered job-scoped file", async t => {
  const f = await fixture(t);
  const store = createParol6PrivateIntakeStore({ rootDir: f.root, evidencePackage });
  const result = await store.readLocalPdf({ jobId: f.jobId, sourceId: evidencePackage.document.sourceId });
  assert.deepEqual(Buffer.from(result.bytes), bytes);
  assert.equal(result.fileName, evidencePackage.document.localFileName);
});

test("private intake store rejects symlinked PDF files", async t => {
  const f = await fixture(t);
  const linkPath = f.filePath + ".link";
  await rm(f.filePath);
  await symlink("/etc/hosts", f.filePath);
  const store = createParol6PrivateIntakeStore({ rootDir: f.root, evidencePackage });
  await assert.rejects(
    store.readLocalPdf({ jobId: f.jobId, sourceId: evidencePackage.document.sourceId }),
    /PAROL6_PRIVATE_INTAKE_FILE_INVALID/,
  );
  await rm(linkPath, { force: true });
});

test("private intake store rejects wrong source, traversal and non-private file permissions", async t => {
  const f = await fixture(t);
  const store = createParol6PrivateIntakeStore({ rootDir: f.root, evidencePackage });
  await assert.rejects(
    store.readLocalPdf({ jobId: "../escape", sourceId: evidencePackage.document.sourceId }),
    /PAROL6_PRIVATE_INTAKE_IDENTITY_INVALID/,
  );
  await assert.rejects(
    store.readLocalPdf({ jobId: f.jobId, sourceId: "src-other" }),
    /PAROL6_PRIVATE_INTAKE_IDENTITY_INVALID/,
  );
  await chmod(f.filePath, 0o644);
  await assert.rejects(
    store.readLocalPdf({ jobId: f.jobId, sourceId: evidencePackage.document.sourceId }),
    /PAROL6_PRIVATE_INTAKE_FILE_INVALID/,
  );
});
