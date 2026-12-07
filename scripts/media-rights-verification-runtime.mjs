import { lstat, mkdir, realpath } from "node:fs/promises";
import path from "node:path";
import { createPublicationAuditStore, verifyPublicationAuditLog } from "./publication-audit-store.mjs";
import { runMediaRightsVerificationBatch } from "./media-rights-verification-batch.mjs";

const isWithin = (root, target) => {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
};

/**
 * Runs metadata-only media rights verification with a private, durable audit log.
 * The audit file must remain outside the public site directory. No media binaries
 * are downloaded and this runtime never changes the catalogue or publishes assets.
 */
export async function runFileBackedMediaRightsVerification({
  queue, auditPath, publicRoot, verify, fetchImpl = globalThis.fetch,
  now = new Date().toISOString(), maxItems = 100
} = {}) {
  if (typeof auditPath !== "string" || !auditPath.trim() ||
      typeof publicRoot !== "string" || !publicRoot.trim()) {
    throw new TypeError("auditPath and publicRoot are required");
  }
  const audit = path.resolve(auditPath);
  const root = path.resolve(publicRoot);
  if (isWithin(root, audit)) {
    throw new TypeError("media rights auditPath must be outside publicRoot");
  }
  await mkdir(root, { recursive: true });
  await mkdir(path.dirname(audit), { recursive: true });
  const [realRoot, realAuditDir] = await Promise.all([
    realpath(root), realpath(path.dirname(audit))
  ]);
  if (isWithin(realRoot, realAuditDir)) {
    throw new Error("MEDIA_AUDIT_PRIVATE_PATH_VIOLATION: audit directory resolves inside publicRoot");
  }
  try {
    const stat = await lstat(audit);
    if (stat.isSymbolicLink()) throw new Error("MEDIA_AUDIT_PRIVATE_PATH_VIOLATION: audit file must not be a symbolic link");
    if (!stat.isFile()) throw new TypeError("auditPath must identify a regular file");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const recordAudit = createPublicationAuditStore({ filePath: audit });
  const report = await runMediaRightsVerificationBatch({
    queue, verify, fetchImpl, now, maxItems, recordAudit
  });
  const auditIntegrity = await verifyPublicationAuditLog(audit);
  if (!auditIntegrity.valid) {
    throw new Error("MEDIA_AUDIT_INTEGRITY_FAILURE: " + auditIntegrity.reason);
  }
  return {
    ...report,
    auditPersistence: {
      ...report.auditPersistence,
      fileBacked: true,
      integrity: auditIntegrity
    },
    publicationEligible: false,
    catalogMutationAllowed: false
  };
}
