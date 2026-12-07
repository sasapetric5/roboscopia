import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, realpath, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { REQUIRED_PUBLICATION_GATES } from "./publication-readiness-engine.mjs";

const ID = /^[a-z0-9][a-z0-9._-]{0,119}$/i;
const sha256 = value => createHash("sha256").update(value).digest("hex");
const canonical = value => JSON.stringify(value);
const isWithin = (root, target) => {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
};

function assertReadiness(readiness) {
  if (!readiness || readiness.decision !== "publish" || readiness.publishEligible !== true ||
      !ID.test(readiness.pageId ?? "") || !ID.test(readiness.decisionId ?? "") ||
      !Array.isArray(readiness.gates)) throw new Error("PUBLICATION_READINESS_NOT_APPROVED");
  const byName = new Map(readiness.gates.map(gate => [gate.name, gate]));
  if (REQUIRED_PUBLICATION_GATES.some(name => byName.get(name)?.status !== "passed") ||
      byName.size !== REQUIRED_PUBLICATION_GATES.length) throw new Error("PUBLICATION_GATE_SET_INCOMPLETE");
}
function assertRecord(record, pageId) {
  if (!record || typeof record !== "object" || Array.isArray(record) || record.id !== pageId ||
      !ID.test(record.id) || typeof record.manufacturer !== "string" || !record.manufacturer.trim() ||
      typeof record.model !== "string" || !record.model.trim() ||
      typeof record.category !== "string" || !record.category.trim()) {
    throw new TypeError("PUBLISH_RECORD_INVALID_OR_ID_MISMATCH");
  }
  if (!Array.isArray(record.specifications) || !Array.isArray(record.media)) {
    throw new TypeError("PUBLISH_RECORD_REQUIRES_SPECIFICATIONS_AND_MEDIA_ARRAYS");
  }
}

/**
 * Atomic, idempotent JSON catalog publisher.
 * Requires all ten readiness gates to pass and a private lock path outside the public site.
 */
export function createAtomicCatalogPublisher({ catalogPath, lockPath, publicRoot, validateCatalog } = {}) {
  if (typeof catalogPath !== "string" || !catalogPath.trim() ||
      typeof lockPath !== "string" || !lockPath.trim() ||
      typeof publicRoot !== "string" || !publicRoot.trim() ||
      path.resolve(catalogPath) === path.resolve(lockPath)) {
    throw new TypeError("catalogPath, publicRoot and a separate private lockPath are required");
  }
  if (typeof validateCatalog !== "function") throw new TypeError("validateCatalog callback is required");
  const target = path.resolve(catalogPath);
  const lock = path.resolve(lockPath);
  const publicDirectory = path.resolve(publicRoot);
  if (!isWithin(publicDirectory, target) || target === publicDirectory || isWithin(publicDirectory, lock)) {
    throw new TypeError("catalogPath must be inside publicRoot and lockPath must be outside publicRoot");
  }

  return async function publish({ record, readiness, expectedCatalogSha256 } = {}) {
    assertReadiness(readiness);
    assertRecord(record, readiness.pageId);
    if (!/^[a-f0-9]{64}$/i.test(expectedCatalogSha256 ?? "")) {
      throw new TypeError("expectedCatalogSha256 must be a SHA-256 digest");
    }
    await mkdir(path.dirname(target), { recursive: true });
    await mkdir(path.dirname(lock), { recursive: true });
    const [realPublicRoot, realCatalogDirectory, realLockDirectory] = await Promise.all([
      realpath(publicDirectory), realpath(path.dirname(target)), realpath(path.dirname(lock)),
    ]);
    if (!isWithin(realPublicRoot, realCatalogDirectory) || isWithin(realPublicRoot, realLockDirectory)) {
      throw new Error("PUBLICATION_PATH_BOUNDARY_VIOLATION: catalog must remain public and lock storage private");
    }
    let lockHandle;
    try {
      lockHandle = await open(lock, "wx", 0o600);
      await lockHandle.writeFile(JSON.stringify({ pid: process.pid, token: randomUUID(), acquiredAt: new Date().toISOString() }));
      await lockHandle.sync();
    } catch (error) {
      if (error.code === "EEXIST") throw new Error("PUBLICATION_LOCKED: another publisher holds the catalog lock");
      throw error;
    }

    let tempPath;
    try {
      const original = await readFile(target);
      const originalHash = sha256(original);
      let database;
      try { database = JSON.parse(original.toString("utf8")); }
      catch { throw new Error("CATALOG_JSON_INVALID"); }
      if (!database || typeof database !== "object" || !Array.isArray(database.records)) {
        throw new Error("CATALOG_SCHEMA_INVALID");
      }
      const existingIndex = database.records.findIndex(item => item?.id === record.id);
      if (existingIndex >= 0) {
        if (sha256(canonical(database.records[existingIndex])) === sha256(canonical(record))) {
          return { success: true, idempotent: true, action: "already_present", reference: record.id, catalogSha256: originalHash };
        }
        throw new Error("IDEMPOTENCY_CONFLICT: existing record ID has different content");
      }
      if (originalHash !== expectedCatalogSha256.toLowerCase()) {
        throw new Error("CATALOG_CHANGED_SINCE_READINESS: regenerate gates against latest catalog");
      }

      const next = structuredClone(database);
      next.records.push(structuredClone(record));
      const validation = await validateCatalog(next);
      if (validation !== true && validation?.valid !== true) throw new Error("CATALOG_VALIDATION_FAILED");

      const serialized = Buffer.from(JSON.stringify(next, null, 2) + "\n", "utf8");
      tempPath = path.join(path.dirname(target), "." + path.basename(target) + "." + randomUUID() + ".tmp");
      const temp = await open(tempPath, "wx", 0o600);
      try { await temp.writeFile(serialized); await temp.sync(); }
      finally { await temp.close(); }
      await rename(tempPath, target);
      tempPath = undefined;
      const directory = await open(path.dirname(target), "r");
      try { await directory.sync(); } finally { await directory.close(); }

      const written = await readFile(target);
      if (sha256(written) !== sha256(serialized)) throw new Error("PUBLISH_READBACK_HASH_MISMATCH");
      const readback = JSON.parse(written.toString("utf8"));
      if (sha256(canonical(readback.records.find(item => item?.id === record.id))) !== sha256(canonical(record))) {
        throw new Error("PUBLISH_READBACK_RECORD_MISMATCH");
      }
      return { success: true, idempotent: false, action: "created", reference: record.id,
        catalogSha256: sha256(written), decisionId: readiness.decisionId };
    } finally {
      if (tempPath) await unlink(tempPath).catch(() => {});
      if (lockHandle) await lockHandle.close();
      await unlink(lock).catch(() => {});
    }
  };
}
