// Executes one authorized, bounded Worker-native discovery job.
// All dependencies are injected so tests can exercise the full path offline.
import { resolveWorkerSourceAuthorization } from "./source-access-registry.mjs";
import { discoverWorkerNativeSource } from "./worker-native-source-discovery.mjs";
import { resolvePdfIntakeHandoff } from "./pdf-intake-handoff.mjs";

const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);

async function stableCandidateId(sourceId, kind, url, captureSha256 = "") {
  const bytes = new TextEncoder().encode([sourceId, kind, url, captureSha256].join("\\n"));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
  return "evc-" + hex.slice(0, 32);
}

async function buildEvidenceCandidates({ sourceId, documentRegistryId, pages, documentCandidates, evidenceRegistry, sourceRegistry }) {
  const candidates = [];
  const pdfIntakeHandoffs = [];
  for (const page of pages.slice(0, 20)) {
    candidates.push({
      candidateId: await stableCandidateId(sourceId, "source_page_capture", page.url, page.captureSha256),
      kind: "source_page_capture", sourceId, documentRegistryId, sourceUrl: page.url,
      captureSha256: page.captureSha256, byteSize: page.byteSize,
      title: page.title, capturedAt: page.capturedAt,
      status: "candidate_for_review", factualVerification: "not_performed",
      processingStatus: "not_started", publicDisplayStatus: "not_authorized",
    });
  }
  const boundedDocuments = documentCandidates.slice(0, 50);
  for (const document of boundedDocuments) {
    const handoff = resolvePdfIntakeHandoff({ candidate: document, documentRegistry: evidenceRegistry, sourceRegistry });
    pdfIntakeHandoffs.push({ candidateUrl: document.url, ...handoff });
    candidates.push({
      candidateId: await stableCandidateId(sourceId, "document_reference", document.url),
      kind: "document_reference", sourceId, documentRegistryId, sourceUrl: document.url,
      captureSha256: null, byteSize: null, title: null, capturedAt: null,
      status: handoff.status === "ready_for_authorized_node_intake" ? "awaiting_authorized_node_intake" : "awaiting_document_rights",
      factualVerification: "not_performed", downloadEligible: handoff.downloadEligible === true,
      reason: handoff.reasonCodes?.[0] || null,
      pdfIntakeHandoffStatus: handoff.status,
      pdfIntakeHandoffReasonCodes: handoff.reasonCodes || [],
      pdfIntakeHandoffDocumentId: handoff.documentId || null,
      processingStatus: "not_started", publicDisplayStatus: "not_authorized",
    });
  }
  return { candidates, pdfIntakeHandoffs, documentCandidatesOmitted: Math.max(0, documentCandidates.length - boundedDocuments.length) };
}

function validRequest(input) {
  return plain(input) && input.schemaVersion === 1 && input.kind === "discover" &&
    JOB_ID.test(input.jobId || "") &&
    typeof input.documentRegistryId === "string" &&
    /^[a-z0-9][a-z0-9._-]{1,127}$/i.test(input.documentRegistryId) &&
    typeof input.sourceId === "string" && /^src-\d{4,}$/.test(input.sourceId) &&
    typeof input.sourcePageUrl === "string" && input.sourcePageUrl.length <= 2048 &&
    Number.isSafeInteger(input.maxPages) && input.maxPages >= 1 && input.maxPages <= 20 &&
    Number.isSafeInteger(input.maxDepth) && input.maxDepth >= 0 && input.maxDepth <= 2 &&
    Object.keys(input).every(key => ["schemaVersion","kind","jobId","documentRegistryId","sourceId","sourcePageUrl","maxPages","maxDepth","queuedAt"].includes(key));
}

export function createRoboscopiaDiscoveryExecutor({
  evidenceRegistry, accessRegistry, sourceRegistry, fetchImpl = fetch,
  persistResult, now = () => new Date().toISOString(),
} = {}) {
  if (typeof persistResult !== "function") throw new TypeError("DISCOVERY_RESULT_PERSISTENCE_REQUIRED");
  return async function execute(input, claim) {
    if (!validRequest(input)) return { ok: false, code: "DISCOVERY_QUEUE_MESSAGE_INVALID", terminal: true };
    const resolved = resolveWorkerSourceAuthorization({
      url: input.sourcePageUrl, evidenceRegistry, accessRegistry,
    });
    if (!resolved.allowed) {
      const denied = {
        schemaVersion: 1, jobId: input.jobId, status: "held",
        documentRegistryId: input.documentRegistryId, sourceId: input.sourceId,
        reasonCode: resolved.code, fetched: 0, capturedAt: now(),
        policy: { networkRequestMade: false, evidenceApproved: false, catalogMutation: false, publication: false },
      };
      await persistResult(denied, claim);
      return { ok: true, status: "held", reasonCode: resolved.code, result: denied };
    }
    if (resolved.source.documentRegistryId !== input.documentRegistryId ||
        resolved.source.id !== input.sourceId ||
        resolved.source.sourcePageUrl !== new URL(input.sourcePageUrl).toString()) {
      const denied = {
        schemaVersion: 1, jobId: input.jobId, status: "held",
        documentRegistryId: input.documentRegistryId, sourceId: input.sourceId,
        reasonCode: "QUEUE_SOURCE_BINDING_MISMATCH", fetched: 0, capturedAt: now(),
        policy: { networkRequestMade: false, evidenceApproved: false, catalogMutation: false, publication: false },
      };
      await persistResult(denied, claim);
      return { ok: true, status: "held", reasonCode: denied.reasonCode, result: denied };
    }
    const discovery = await discoverWorkerNativeSource({
      source: resolved.source, policy: accessRegistry.policy, fetchImpl,
      now, maxPages: input.maxPages, maxDepth: input.maxDepth,
    });
    // A robots.txt transport/availability failure is a transient, fail-closed
    // condition: retry the job, but never continue to source-page requests.
    if (!discovery.ok && discovery.code === "ROBOTS_UNAVAILABLE_FAIL_CLOSED") {
      return { ok: false, retryable: true, code: discovery.code };
    }
    const intake = discovery.ok ? await buildEvidenceCandidates({
      sourceId: input.sourceId, documentRegistryId: input.documentRegistryId,
      pages: discovery.pages, documentCandidates: discovery.documentCandidates,
      evidenceRegistry, sourceRegistry,
    }) : null;
    const result = discovery.ok ? {
      schemaVersion: 1, jobId: input.jobId, status: "completed",
      documentRegistryId: input.documentRegistryId, sourceId: input.sourceId,
      capturedAt: now(), pages: discovery.pages.slice(0, 20),
      documentCandidates: discovery.documentCandidates.slice(0, 50),
      evidenceCandidates: intake.candidates,
      pdfIntakeHandoffs: intake.pdfIntakeHandoffs,
      documentCandidatesOmitted: intake.documentCandidatesOmitted,
      rejected: discovery.rejected.slice(0, 50),
      counts: { ...discovery.counts, evidenceCandidates: intake.candidates.length },
      policy: discovery.policy,
    } : {
      schemaVersion: 1, jobId: input.jobId, status: "held",
      documentRegistryId: input.documentRegistryId, sourceId: input.sourceId,
      reasonCode: discovery.code, detail: String(discovery.detail || "").slice(0, 300),
      fetched: discovery.fetched || 0, capturedAt: now(),
      policy: { evidenceApproved: false, catalogMutation: false, publication: false },
    };
    await persistResult(result, claim);
    return { ok: true, status: result.status, result };
  };
}

/** Queue consumer for discovery jobs; legal/identity holds are terminal, infra failures retry. */
export function createRoboscopiaDiscoveryQueueHandler({ execute, claimJob, now = () => Date.now() } = {}) {
  if (typeof execute !== "function" || typeof claimJob !== "function") {
    throw new TypeError("DISCOVERY_QUEUE_DEPENDENCIES_REQUIRED");
  }
  return async function discoveryQueue(batch) {
    for (const message of batch.messages || []) {
      const body = message.body;
      if (!validRequest(body)) { message.ack(); continue; }
      try {
        const claim = await claimJob(body.jobId);
        if (!claim?.ok) {
          message.retry({ delaySeconds: 60 });
          continue;
        }
        if (claim.claimed !== true) {
          if (claim.terminal === true) message.ack();
          else message.retry({ delaySeconds: Math.min(900, Math.max(1, claim.retryAfterSeconds || 30)) });
          continue;
        }
        const result = await execute(body, claim);
        if (!result || result.ok !== true) {
          if (result?.terminal) message.ack();
          else message.retry({ delaySeconds: 60 });
          continue;
        }
        message.ack();
      } catch {
        const attempts = Number.isSafeInteger(message.attempts) && message.attempts > 0 ? message.attempts : 1;
        message.retry({ delaySeconds: Math.min(30 * (2 ** Math.min(attempts - 1, 5)), 900) });
      }
    }
  };
}
