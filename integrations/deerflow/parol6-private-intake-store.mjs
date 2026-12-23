import { constants as fsConstants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_PDF_BYTES = 25 * 1024 * 1024;

function fail(code) {
  throw new Error(code);
}

async function privateDirectory(directory, code) {
  const details = await lstat(directory).catch(() => null);
  if (!details || !details.isDirectory() || details.isSymbolicLink() || (details.mode & 0o077) !== 0) {
    fail(code);
  }
  const resolved = await realpath(directory);
  if (resolved !== directory) fail(code + "_PATH_MISMATCH");
  return details;
}

/**
 * Read-only intake adapter for a private VM directory.
 * Files are pre-staged at <root>/<jobId>/<registered localFileName> with mode 0600.
 * This adapter never creates files, follows symlinks, downloads, or accepts paths
 * from queue messages.
 */
export function createParol6PrivateIntakeStore({ rootDir, evidencePackage } = {}) {
  if (typeof rootDir !== "string" || !rootDir.trim() ||
      !evidencePackage?.document?.sourceId ||
      typeof evidencePackage.document.localFileName !== "string") {
    throw new TypeError("PAROL6_PRIVATE_INTAKE_CONFIG_REQUIRED");
  }
  const root = path.resolve(rootDir);
  const fileName = evidencePackage.document.localFileName;
  if (!fileName || fileName !== path.basename(fileName) || fileName.includes("/") || fileName.includes("\\")) {
    throw new Error("PAROL6_PRIVATE_INTAKE_FILENAME_INVALID");
  }

  return Object.freeze({
    async readLocalPdf({ jobId, sourceId, signal } = {}) {
      if (!ID.test(jobId || "") || sourceId !== evidencePackage.document.sourceId) {
        fail("PAROL6_PRIVATE_INTAKE_IDENTITY_INVALID");
      }
      if (signal?.aborted) fail("PAROL6_EXTRACTION_CANCELLED");

      await privateDirectory(root, "PAROL6_PRIVATE_INTAKE_ROOT_INVALID");
      const jobDirectory = path.join(root, jobId);
      await privateDirectory(jobDirectory, "PAROL6_PRIVATE_INTAKE_JOB_DIRECTORY_INVALID");
      const target = path.join(jobDirectory, fileName);
      const before = await lstat(target).catch(() => null);
      if (!before || !before.isFile() || before.isSymbolicLink() ||
          before.size < 8 || before.size > MAX_PDF_BYTES ||
          (before.mode & 0o077) !== 0 || before.nlink !== 1) {
        fail("PAROL6_PRIVATE_INTAKE_FILE_INVALID");
      }

      const handle = await open(target, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev ||
            opened.size !== before.size || opened.nlink !== 1 ||
            (opened.mode & 0o077) !== 0 || opened.size > MAX_PDF_BYTES) {
          fail("PAROL6_PRIVATE_INTAKE_FILE_CHANGED");
        }
        const bytes = await handle.readFile();
        if (signal?.aborted) fail("PAROL6_EXTRACTION_CANCELLED");
        if (bytes.length !== before.size || bytes.length < 8 || bytes.length > MAX_PDF_BYTES) {
          fail("PAROL6_PRIVATE_INTAKE_SIZE_MISMATCH");
        }
        return { bytes, fileName };
      } finally {
        await handle.close();
      }
    },
  });
}

export const PAROL6_PRIVATE_INTAKE_LIMITS = Object.freeze({
  maxPdfBytes: MAX_PDF_BYTES,
  directoryMode: "0700",
  fileMode: "0600",
});
