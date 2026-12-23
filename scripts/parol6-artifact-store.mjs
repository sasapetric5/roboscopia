import { createHash, randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, open, link, unlink, realpath } from "node:fs/promises";
import path from "node:path";

const STEPS = new Set(["research", "extraction", "evidence", "rights", "review"]);
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SHA = /^[a-f0-9]{64}$/;
const CONTENT_TYPE = "application/json";
const DEFAULT_MAX_BYTES = 1_048_576;

function fail(code) {
  throw new Error(code);
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function validateIdentity(jobId, step) {
  if (!ID.test(jobId || "") || !STEPS.has(step)) fail("PAROL6_ARTIFACT_IDENTITY_INVALID");
}

function validateRef(ref, jobId, step) {
  if (!ref || typeof ref !== "object" || Array.isArray(ref) ||
      Object.keys(ref).length !== 4 ||
      Object.keys(ref).some(key => !["key", "sha256", "contentType", "byteSize"].includes(key)) ||
      !SHA.test(ref.sha256 || "") ||
      ref.key !== `parol6/${jobId}/${step}/${ref.sha256}.json` ||
      ref.contentType !== CONTENT_TYPE ||
      !Number.isSafeInteger(ref.byteSize) || ref.byteSize < 2 || ref.byteSize > DEFAULT_MAX_BYTES) {
    fail("PAROL6_ARTIFACT_REFERENCE_INVALID");
  }
}

async function assertDirectory(directory, create = false) {
  if (create) await mkdir(directory, { mode: 0o700 }).catch(error => {
    if (error.code !== "EEXIST") throw error;
  });
  const stat = await lstat(directory).catch(() => null);
  if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) fail("PAROL6_ARTIFACT_PATH_NOT_DIRECTORY");
}

async function openRegularFile(filePath, flags, mode) {
  const noFollow = fsConstants.O_NOFOLLOW || 0;
  return open(filePath, flags | noFollow, mode);
}

/**
 * Filesystem artifact store for a dedicated, isolated DeerFlow Linux runtime.
 * Durable Objects store only the returned bounded reference, never artifact bytes.
 */
export function createParol6ArtifactStore({ rootDir, maxBytes = DEFAULT_MAX_BYTES } = {}) {
  if (typeof rootDir !== "string" || !rootDir.trim() ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 2 || maxBytes > DEFAULT_MAX_BYTES) {
    throw new TypeError("PAROL6_ARTIFACT_STORE_CONFIG_REQUIRED");
  }

  const configuredRoot = path.resolve(rootDir);

  async function prepareDirectory(jobId, step) {
    await mkdir(configuredRoot, { recursive: true, mode: 0o700 });
    await assertDirectory(configuredRoot);
    const canonicalRoot = await realpath(configuredRoot);
    if (canonicalRoot !== configuredRoot) fail("PAROL6_ARTIFACT_ROOT_SYMLINK_REJECTED");

    const parol6Dir = path.join(canonicalRoot, "parol6");
    await assertDirectory(parol6Dir, true);
    const jobDir = path.join(parol6Dir, jobId);
    await assertDirectory(jobDir, true);
    const stepDir = path.join(jobDir, step);
    await assertDirectory(stepDir, true);
    return stepDir;
  }

  async function readVerified(ref, jobId, step, directory) {
    const target = path.join(directory, ref.sha256 + ".json");
    const before = await lstat(target).catch(() => null);
    if (!before || !before.isFile() || before.isSymbolicLink()) fail("PAROL6_ARTIFACT_NOT_REGULAR_FILE");
    if (before.size > maxBytes || before.size !== ref.byteSize) fail("PAROL6_ARTIFACT_SIZE_MISMATCH");

    const handle = await openRegularFile(target, fsConstants.O_RDONLY, 0);
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev ||
          opened.size !== before.size || opened.size > maxBytes) {
        fail("PAROL6_ARTIFACT_FILE_CHANGED");
      }
      const bytes = await handle.readFile();
      if (bytes.length !== ref.byteSize || digest(bytes) !== ref.sha256) {
        fail("PAROL6_ARTIFACT_DIGEST_MISMATCH");
      }
      let value;
      try { value = JSON.parse(bytes.toString("utf8")); }
      catch { fail("PAROL6_ARTIFACT_JSON_INVALID"); }
      if (!value || typeof value !== "object" || Array.isArray(value)) fail("PAROL6_ARTIFACT_JSON_INVALID");
      return { value, bytes, artifactRef: ref };
    } finally {
      await handle.close();
    }
  }

  return Object.freeze({
    async put({ jobId, step, value } = {}) {
      validateIdentity(jobId, step);
      if (!value || typeof value !== "object" || Array.isArray(value)) fail("PAROL6_ARTIFACT_VALUE_INVALID");
      const bytes = Buffer.from(JSON.stringify(value), "utf8");
      if (bytes.length < 2 || bytes.length > maxBytes) fail("PAROL6_ARTIFACT_SIZE_LIMIT");
      const sha256 = digest(bytes);
      const artifactRef = {
        key: `parol6/${jobId}/${step}/${sha256}.json`,
        sha256, contentType: CONTENT_TYPE, byteSize: bytes.length,
      };
      const directory = await prepareDirectory(jobId, step);
      const target = path.join(directory, sha256 + ".json");
      const temporary = path.join(directory, ".tmp-" + randomUUID());
      const handle = await openRegularFile(temporary, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }

      try {
        await link(temporary, target);
        return { created: true, artifactRef };
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const existing = await readVerified(artifactRef, jobId, step, directory);
        if (!existing.bytes.equals(bytes)) fail("PAROL6_ARTIFACT_CONTENT_CONFLICT");
        return { created: false, artifactRef };
      } finally {
        await unlink(temporary).catch(() => {});
      }
    },

    async get({ jobId, step, artifactRef } = {}) {
      validateIdentity(jobId, step);
      validateRef(artifactRef, jobId, step);
      if (artifactRef.byteSize > maxBytes) fail("PAROL6_ARTIFACT_SIZE_LIMIT");
      const directory = await prepareDirectory(jobId, step);
      return readVerified(artifactRef, jobId, step, directory);
    },
  });
}
