import { createHash } from "node:crypto";
import { open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const MATCH_REVIEW_OUTCOMES = new Set([
  "supported",
  "partially_supported",
  "contradicted",
  "not_applicable",
]);

const DOCUMENT_ID = "source-robotics-parol6-manual-release1-2026-a";
const SHA256 = /^[a-f0-9]{64}$/i;
const digest = (value) => createHash("sha256").update(value).digest("hex");

function fail(message) {
  const error = new Error(message);
  error.code = "INVALID_MATCH_REVIEW_DECISION";
  throw error;
}

/** Validate that a reviewer decision is bound to one current, exact pilot match. */
export function createEvidenceMatchingDecision(input, matchingReport, {
  modelId = "parol6",
  documentId = DOCUMENT_ID,
  decidedAt = new Date().toISOString(),
} = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("Decision must be an object.");
  if (!matchingReport || !Array.isArray(matchingReport.matches)) fail("Current matching report is required.");
  if (typeof input.matchId !== "string" || !input.matchId.trim()) fail("matchId is required.");
  const matches = matchingReport.matches.filter((item) => item.matchId === input.matchId);
  if (matches.length !== 1) fail("matchId must resolve to exactly one result in the current matching report.");
  const match = matches[0];
  if (match.catalog?.modelId !== modelId || match.evidence?.modelId !== modelId ||
      match.evidence?.documentId !== documentId) {
    fail("Decision is outside the exact PAROL6 model/document review scope.");
  }
  if (!SHA256.test(match.evidence?.documentSha256 ?? "")) fail("Current match has no valid document SHA-256.");
  if (typeof input.outcome !== "string" || !MATCH_REVIEW_OUTCOMES.has(input.outcome)) {
    fail("Outcome must be supported, partially_supported, contradicted or not_applicable.");
  }
  if (typeof input.evidenceLocator !== "string" || !input.evidenceLocator.trim()) {
    fail("A precise evidenceLocator is required.");
  }
  if (typeof input.note !== "string" || !input.note.trim()) fail("A non-empty reviewer note is required.");
  if (typeof input.reviewer !== "string" || !input.reviewer.trim()) fail("Reviewer identity is required.");
  if (!Number.isFinite(Date.parse(decidedAt))) fail("Decision timestamp must be a valid date.");
  return {
    matchId: match.matchId,
    claimId: match.claimId,
    candidateId: match.candidateId,
    modelId,
    documentId,
    documentSha256: match.evidence.documentSha256,
    sourceId: match.evidence.sourceId ?? null,
    outcome: input.outcome,
    evidenceLocator: input.evidenceLocator.trim(),
    note: input.note.trim(),
    reviewer: input.reviewer.trim(),
    reviewedAt: decidedAt,
    catalogMutation: false,
    publicationApproval: false,
  };
}

/** Extend an immutable, hash-chained event log without modifying earlier events. */
export function appendEvidenceMatchingDecision(store, decision) {
  if (!store || typeof store !== "object" || !Array.isArray(store.events)) {
    fail("Evidence matching decision store is invalid.");
  }
  const previous = store.events.at(-1) ?? null;
  const previousHash = previous?.eventHash ?? "GENESIS";
  let verifiedHash = "GENESIS";
  for (let index = 0; index < store.events.length; index++) {
    const event = store.events[index];
    if (event.sequence !== index + 1 || event.previousHash !== verifiedHash ||
        event.eventHash !== digest(verifiedHash + JSON.stringify(event.decision))) {
      fail("Existing decision event hash chain is invalid.");
    }
    verifiedHash = event.eventHash;
  }
  if (store.eventCount !== undefined && store.eventCount !== store.events.length) {
    fail("Existing decision event count does not match the event log.");
  }
  if (store.headHash !== undefined && store.headHash !== verifiedHash) {
    fail("Existing decision store head hash does not match the event log.");
  }
  const lastDecision = previous?.decision;
  if (lastDecision && lastDecision.matchId === decision.matchId &&
      lastDecision.outcome === decision.outcome &&
      lastDecision.evidenceLocator === decision.evidenceLocator &&
      lastDecision.note === decision.note && lastDecision.reviewer === decision.reviewer) {
    fail("Identical matching review decision already exists; add a meaningful update instead.");
  }
  const sequence = store.events.length + 1;
  const event = {
    sequence,
    previousHash,
    decision,
    eventHash: digest(previousHash + JSON.stringify(decision)),
  };
  return {
    schemaVersion: "1.0.0",
    updatedAt: decision.reviewedAt,
    eventCount: sequence,
    headHash: event.eventHash,
    events: [...store.events, event],
    policy: { appendOnly: true, hashChained: true, catalogMutation: false, publicationApproval: false },
  };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const input = {
    matchId: option("--match-id"),
    outcome: option("--outcome"),
    evidenceLocator: option("--locator"),
    note: option("--note"),
    reviewer: option("--reviewer"),
  };
  if (Object.values(input).some((value) => !value)) {
    throw new Error('Usage: node scripts/record-evidence-matching-decision.mjs --match-id ID --outcome supported|partially_supported|contradicted|not_applicable --locator "PDF p.X, section/table" --note "review note" --reviewer "reviewer"');
  }
  const reportPath = resolve(option("--matching-report") ?? "artifacts/phase1/evidence-matching-report.json");
  const storePath = resolve(option("--store") ?? "data/evidence-matching-decisions.json");
  const matchingReport = JSON.parse(await readFile(reportPath, "utf8"));
  const decision = createEvidenceMatchingDecision(input, matchingReport);
  const lockPath = storePath + ".lock";
  let lock;
  try { lock = await open(lockPath, "wx"); }
  catch (error) {
    if (error.code === "EEXIST") throw new Error("Decision store is locked; retry after the current writer completes.");
    throw error;
  }
  const temporaryPath = storePath + ".tmp-" + process.pid;
  try {
    let store = { schemaVersion: "1.0.0", events: [] };
    try { store = JSON.parse(await readFile(storePath, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (!Array.isArray(store.events)) throw new Error("Decision store is invalid.");
    const next = appendEvidenceMatchingDecision(store, decision);
    await writeFile(temporaryPath, JSON.stringify(next, null, 2) + "\n", { flag: "wx" });
    await rename(temporaryPath, storePath);
  } finally {
    await lock.close();
    await unlink(lockPath).catch(() => {});
    await unlink(temporaryPath).catch(() => {});
  }
  process.stdout.write(JSON.stringify({
    status: "HUMAN_REVIEW_DECISION_RECORDED",
    matchId: decision.matchId,
    outcome: decision.outcome,
    catalogMutation: false,
    publicationApproval: false,
  }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`Evidence matching decision was not saved: ${error.message}\n`);
    process.exitCode = 1;
  });
}
