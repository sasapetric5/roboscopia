import { createHash } from "node:crypto";
import { mkdir, open, readFile } from "node:fs/promises";
import path from "node:path";

const GENESIS = "0".repeat(64);
const SAFE_ID = /^[a-z0-9][a-z0-9._-]{0,119}$/i;
const EVENT_TYPES = new Set(["decision", "published", "publication_failed", "review_enqueued", "candidate_quarantined", "owner_quarantine_decision", "review_resolved", "review_auto_triaged", "media_rights_verified", "media_rights_exception", "media_rights_deferred", "pilot_run_started", "pilot_candidate_evaluated", "pilot_run_interrupted", "pilot_run_completed"]);

function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
}
function digest(value) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}
function validateEvent(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) throw new TypeError("audit event must be an object");
  if (!SAFE_ID.test(event.candidateId ?? "") || !SAFE_ID.test(event.decisionId ?? "")) {
    throw new TypeError("audit event requires stable candidateId and decisionId");
  }
  if (!EVENT_TYPES.has(event.event)) throw new TypeError("audit event type is not allowed");
  if (typeof event.generatedAt !== "string" || !Number.isFinite(Date.parse(event.generatedAt))) {
    throw new TypeError("audit event requires a valid generatedAt timestamp");
  }
}

/** Read and cryptographically verify the append-only hash chain. */
export async function verifyPublicationAuditLog(filePath) {
  const absolute = path.resolve(filePath);
  let content;
  try { content = await readFile(absolute, "utf8"); }
  catch (error) { if (error.code === "ENOENT") return { valid: true, entries: 0, headHash: GENESIS }; throw error; }
  let previousHash = GENESIS;
  const seen = new Set();
  const lines = content.split("\n").filter(Boolean);
  for (let index = 0; index < lines.length; index++) {
    let entry;
    try { entry = JSON.parse(lines[index]); } catch { return { valid: false, entries: index, reason: "INVALID_JSON", line: index + 1 }; }
    const { hash, ...payload } = entry;
    if (payload.sequence !== index + 1 || payload.previousHash !== previousHash ||
        hash !== digest(payload)) {
      return { valid: false, entries: index, reason: "HASH_CHAIN_MISMATCH", line: index + 1 };
    }
    const eventKey = payload.decisionId + ":" + payload.event;
    if (seen.has(eventKey)) return { valid: false, entries: index, reason: "DUPLICATE_EVENT", line: index + 1 };
    seen.add(eventKey);
    previousHash = hash;
  }
  return { valid: true, entries: lines.length, headHash: previousHash };
}

/**
 * Creates a durable JSONL audit sink. Every append is fsynced, hash chained,
 * and idempotent per (decisionId,event). Use a private workspace path, not a
 * public web directory. One writer process per file is required.
 */
export function createPublicationAuditStore({ filePath } = {}) {
  if (typeof filePath !== "string" || !filePath.trim()) throw new TypeError("filePath is required");
  const absolute = path.resolve(filePath);
  return async function recordAudit(event) {
    validateEvent(event);
    await mkdir(path.dirname(absolute), { recursive: true });
    const current = await verifyPublicationAuditLog(absolute);
    if (!current.valid) throw new Error("publication audit integrity failure: " + current.reason);
    const content = await readFile(absolute, "utf8").catch(error => error.code === "ENOENT" ? "" : Promise.reject(error));
    const entries = content.split("\n").filter(Boolean).map(line => JSON.parse(line));
    const existing = entries.find(item => item.decisionId === event.decisionId && item.event === event.event);
    if (existing) {
      if (digest(Object.fromEntries(Object.entries(existing).filter(([key]) => key !== "hash" && key !== "sequence" && key !== "previousHash"))) !==
          digest(Object.fromEntries(Object.entries(event).filter(([key]) => key !== "sequence" && key !== "previousHash" && key !== "hash")))) {
        throw new Error("idempotency conflict: same decision event has different content");
      }
      return { appended: false, idempotent: true, sequence: existing.sequence, hash: existing.hash };
    }
    const payload = {
      ...event,
      sequence: entries.length + 1,
      previousHash: current.headHash,
    };
    const entry = { ...payload, hash: digest(payload) };
    const handle = await open(absolute, "a", 0o600);
    try {
      await handle.writeFile(JSON.stringify(entry) + "\n", "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    return { appended: true, idempotent: false, sequence: entry.sequence, hash: entry.hash };
  };
}
