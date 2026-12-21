// Roboscopia Worker: isolated owner quarantine panel plus the existing spider scaffold.
import { RoboscopiaSpiderLedgerDO } from "../adapters/roboscopia-spider-ledger-do.mjs";
import evidenceRegistry from "../data/evidence-document-registry.json" with { type: "json" };
import accessRegistry from "../data/source-access-registry.json" with { type: "json" };
import sourceRegistry from "../data/robots.json" with { type: "json" };
import {
  createRoboscopiaDiscoveryExecutor, createRoboscopiaDiscoveryQueueHandler,
} from "../adapters/roboscopia-worker-discovery-executor.mjs";
import { RoboscopiaQuarantineStoreDO } from "./quarantine-store-do.mjs";
import { handleAuthorizedPdfIntakeQueue } from "./authorized-pdf-intake-queue.mjs";
import { verifyCloudflareAccessJwt, verifyQuarantineIngestSignature } from "./quarantine-auth.mjs";
import { buildOwnerQuarantineList, ownerQuarantineControls, validateOwnerDecision } from "./quarantine-policy.mjs";
import { quarantinePanelHtml } from "./quarantine-panel.mjs";
import {
  createRoboscopiaDeadLetterHandler,
  createRoboscopiaSpiderQueueHandler,
  getRoboscopiaRetryDelaySeconds,
} from "../adapters/roboscopia-spider-queue.mjs";

export { RoboscopiaSpiderLedgerDO, RoboscopiaQuarantineStoreDO };

export function createRoboscopiaWorkerQueueHandlers({ providers, authorizeSource, now = () => Date.now() } = {}) {
  return {
    queue: createRoboscopiaSpiderQueueHandler({ providers, authorizeSource, now }),
    deadLetter: createRoboscopiaDeadLetterHandler({ now }),
  };
}

const deadLetterHandler = createRoboscopiaDeadLetterHandler();
function discoveryLedgerStub(env, jobId) {
  const ns = env?.ROBO_SPIDER_LEDGER;
  if (!ns || typeof ns.idFromName !== "function" || typeof ns.get !== "function") {
    throw new Error("ROBO_SPIDER_LEDGER_UNAVAILABLE");
  }
  return ns.get(ns.idFromName("job:" + jobId));
}
async function persistDiscoveryResult(env, result, claim) {
  if (!Number.isSafeInteger(claim?.claimVersion) || claim.claimVersion < 1) throw new Error("DISCOVERY_CLAIM_VERSION_REQUIRED");
  const stub = discoveryLedgerStub(env, result.jobId);
  const response = await stub.fetch("https://roboscopia-ledger.internal/job/discovery-result", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobId: result.jobId, result, claimVersion: claim.claimVersion, now: Date.now() }),
  });
  const data = await response.json();
  if (!response.ok || data?.ok !== true) throw new Error(data?.code || "DISCOVERY_RESULT_PERSIST_FAILED");
}
async function handleDiscoveryQueue(batch, env) {
  const execute = createRoboscopiaDiscoveryExecutor({
    evidenceRegistry, accessRegistry, sourceRegistry,
    persistResult: (result, claim) => persistDiscoveryResult(env, result, claim),
  });
  const handler = createRoboscopiaDiscoveryQueueHandler({
    execute,
    claimJob: async jobId => {
      const stub = discoveryLedgerStub(env, jobId);
      const response = await stub.fetch("https://roboscopia-ledger.internal/job/discovery-claim", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId, now: Date.now() }),
      });
      return response.json();
    },
  });
  return handler(batch);
}
const json = (body, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});
const fail = (code, status = 400) => json({ ok: false, code }, status);
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validId = value => typeof value === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(value);
const GATE_STATES = new Set(["passed", "needs_verification", "failed", "quarantine"]);

async function ownerIdentity(request, env) {
  return verifyCloudflareAccessJwt(request.headers.get("cf-access-jwt-assertion"), {
    issuer: env.ACCESS_ISSUER,
    audience: env.ACCESS_AUD,
    ownerEmails: typeof env.OWNER_EMAILS === "string"
      ? env.OWNER_EMAILS.split(",").map(email => email.trim()).filter(Boolean)
      : [],
  });
}
function quarantineStore(env) {
  if (!env.ROBO_QUARANTINE_STORE) throw new Error("QUARANTINE_STORE_NOT_BOUND");
  const id = env.ROBO_QUARANTINE_STORE.idFromName("roboscopia-owner-quarantine");
  return env.ROBO_QUARANTINE_STORE.get(id);
}
async function readEvents(store) {
  const response = await store.fetch("https://quarantine.internal/events/list", { method: "POST" });
  const result = await response.json();
  if (!response.ok || result.ok !== true || !Array.isArray(result.events)) throw new Error(result.code || "QUARANTINE_STORE_UNAVAILABLE");
  return result.events;
}
async function appendEvent(store, eventId, payload) {
  const response = await store.fetch("https://quarantine.internal/events/append", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ eventId, payload }),
  });
  const result = await response.json();
  if (!response.ok || result.ok !== true) throw new Error(result.code || "QUARANTINE_APPEND_FAILED");
  return result;
}
async function appendOwnerDecision(store, payload) {
  const enqueueRecheck = payload.action === "request_automated_recheck";
  const response = await store.fetch("https://quarantine.internal/owner/decision", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ eventId: "owner:" + payload.decisionId, payload, enqueueRecheck }),
  });
  const result = await response.json();
  if (!response.ok || result.ok !== true) throw new Error(result.code || "QUARANTINE_DECISION_FAILED");
  return result;
}
function safeGates(gates) {
  if (!Array.isArray(gates) || gates.length > 32) return null;
  const output = [];
  for (const gate of gates) {
    if (!plain(gate) || typeof gate.name !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(gate.name) ||
        !GATE_STATES.has(gate.status)) return null;
    output.push({
      name: gate.name,
      status: gate.status,
      reasonCodes: Array.isArray(gate.reasonCodes)
        ? gate.reasonCodes.filter(code => typeof code === "string" && /^[A-Z0-9_]{2,80}$/.test(code)).slice(0, 30)
        : [],
      details: typeof gate.details === "string" ? gate.details.slice(0, 500) : "",
    });
  }
  return output;
}
async function handleQuarantineIngest(request, env) {
  if (request.method !== "POST") return fail("METHOD_NOT_ALLOWED", 405);
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 65_536) return fail("REQUEST_TOO_LARGE", 413);
  const validSignature = await verifyQuarantineIngestSignature(raw, {
    timestamp: request.headers.get("x-roboscopia-timestamp"),
    signature: request.headers.get("x-roboscopia-signature"),
    secret: env.QUARANTINE_INGEST_SECRET,
  });
  if (!validSignature) return fail("INGEST_AUTHORIZATION_FAILED", 401);
  let input;
  try { input = JSON.parse(raw); } catch { return fail("INVALID_JSON"); }
  if (!plain(input) || Object.keys(input).some(key => key !== "item") || !plain(input.item)) return fail("INVALID_INGEST");
  const item = input.item;
  const gates = safeGates(item.gates);
  if (!validId(item.candidateId) || !validId(item.decisionId) ||
      typeof item.releaseEligible !== "boolean" ||
      !["reviewable", "restricted", "blocked"].includes(item.quarantineClass) ||
      !gates || !Array.isArray(item.reasonCodes) || item.reasonCodes.length > 50 ||
      item.reasonCodes.some(code => typeof code !== "string" || !/^[A-Z0-9_]{2,80}$/.test(code))) {
    return fail("INVALID_QUARANTINE_ITEM");
  }
  const payload = {
    schemaVersion: "1.0.0",
    event: "candidate_quarantined",
    candidateId: item.candidateId,
    decisionId: item.decisionId,
    quarantineClass: item.quarantineClass,
    releaseEligible: item.releaseEligible,
    reasonCodes: [...new Set(item.reasonCodes)],
    gates,
    priority: typeof item.priority === "string" ? item.priority.slice(0, 40) : "normal",
    generatedAt: typeof item.generatedAt === "string" && Number.isFinite(Date.parse(item.generatedAt))
      ? item.generatedAt : new Date().toISOString(),
  };
  try {
    const result = await appendEvent(quarantineStore(env), "candidate:" + item.decisionId, payload);
    return json({ ok: true, duplicate: result.duplicate === true });
  } catch (error) {
    return fail(error.message || "QUARANTINE_STORE_UNAVAILABLE", error.message === "EVENT_ID_CONFLICT" ? 409 : 503);
  }
}

async function handleOwnerPanel(request, env) {
  let identity;
  try { identity = await ownerIdentity(request, env); }
  catch (error) { return fail(error.message || "OWNER_AUTHORIZATION_REQUIRED", 401); }

  const path = new URL(request.url).pathname;
  if (path === "/owner/quarantine" && request.method === "GET") {
    return new Response(quarantinePanelHtml, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      },
    });
  }

  if (path !== "/owner/api/quarantine") return fail("NOT_FOUND", 404);
  let store;
  try { store = quarantineStore(env); }
  catch { return fail("QUARANTINE_STORE_NOT_CONFIGURED", 503); }

  if (request.method === "GET") {
    try {
      const events = await readEvents(store);
      const items = buildOwnerQuarantineList(events);
      return json({ ok: true, owner: identity.email, items, policy: {
        routineClaimByClaimHumanReview: false,
        ownerReviewOnlyForRightsClearedQuarantineExceptions: true,
        requiredRightsGates: ["publication_rights", "media_rights"],
        ownerMayBypassPublicationGates: false,
        publicationApprovalByOwner: false,
      }});
    } catch (error) { return fail(error.message || "QUARANTINE_STORE_UNAVAILABLE", 503); }
  }

  if (request.method !== "POST") return fail("METHOD_NOT_ALLOWED", 405);
  let input;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 8_192) return fail("REQUEST_TOO_LARGE", 413);
    input = JSON.parse(raw);
  } catch { return fail("INVALID_JSON"); }
  const invalid = validateOwnerDecision(input);
  if (invalid) return fail(invalid);
  try {
    const events = await readEvents(store);
    const item = events.find(event => event.event === "candidate_quarantined" &&
      event.candidateId === input.candidateId && event.decisionId === input.decisionId);
    if (!item || !ownerQuarantineControls(item).available) return fail("OWNER_REVIEW_NOT_AVAILABLE", 403);
    if (events.some(event => event.event === "owner_quarantine_decision" && event.decisionId === input.decisionId)) {
      return fail("QUARANTINE_ALREADY_RESOLVED", 409);
    }
    const event = {
      schemaVersion: "1.0.0",
      event: "owner_quarantine_decision",
      candidateId: item.candidateId,
      decisionId: item.decisionId,
      action: input.action,
      owner: identity.email,
      note: input.note.trim(),
      generatedAt: new Date().toISOString(),
      legalGate: "publication_rights",
      legalGateStatus: "passed",
      mediaRightsGate: "media_rights",
      mediaRightsGateStatus: "passed",
      gatesToBypass: [],
      publicationApproval: false,
      catalogMutation: false,
    };
    const appended = await appendOwnerDecision(store, event);
    return json({
      ok: true,
      accepted: true,
      action: input.action,
      auditRecorded: true,
      duplicate: appended.duplicate === true,
      recheckRequestRecorded: input.action === "request_automated_recheck",
      recheckExecution: appended.recheckStatus,
      recheckJobId: appended.jobId,
      publicationApproval: false,
      catalogMutation: false,
    });
  } catch (error) { return fail(error.message || "QUARANTINE_DECISION_FAILED", 503); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      return json({
        service: "roboscopia-spider-worker",
        status: "discovery_executor_wired",
        spiderLedgerBindingPresent: Boolean(env.ROBO_SPIDER_LEDGER),
        quarantineStoreBindingPresent: Boolean(env.ROBO_QUARANTINE_STORE),
        discoveryQueueHandlerWired: true,
        automatedSourceAccessPolicyEnabled: accessRegistry.policy?.networkAutomation === true &&
          accessRegistry.policy?.scraping === true,
        reviewedSourceGrantCount: Array.isArray(accessRegistry.grants) ? accessRegistry.grants.length : 0,
        crawlExecutionEnabled: accessRegistry.policy?.networkAutomation === true &&
          accessRegistry.policy?.scraping === true && Array.isArray(accessRegistry.grants) &&
          accessRegistry.grants.length > 0,
        catalogMutation: false,
      });
    }
    if (url.pathname === "/_internal/quarantine") return handleQuarantineIngest(request, env);
    if (url.pathname.startsWith("/owner/")) return handleOwnerPanel(request, env);
    return fail("NOT_FOUND", 404);
  },
  async queue(batch, env) {
    if (batch.queue === "roboscopia-spider-dead-letter") return deadLetterHandler(batch, env);
    if (batch.queue === "roboscopia-spider-jobs") {
      const discoveryMessages = (batch.messages || []).filter(message => message.body?.kind === "discover");
      const pdfIntakeMessages = (batch.messages || []).filter(message => message.body?.kind === "authorized_pdf_intake");
      const legacyMessages = (batch.messages || []).filter(message =>
        message.body?.kind !== "discover" && message.body?.kind !== "authorized_pdf_intake");
      if (discoveryMessages.length) await handleDiscoveryQueue({ messages: discoveryMessages }, env);
      if (pdfIntakeMessages.length) await handleAuthorizedPdfIntakeQueue({ messages: pdfIntakeMessages }, {
        env, sourceRegistry, documentRegistry: evidenceRegistry,
      });
      for (const message of legacyMessages) {
        const attempts = Number.isSafeInteger(message.attempts) && message.attempts > 0 ? message.attempts : 1;
        message.retry({ delaySeconds: getRoboscopiaRetryDelaySeconds(attempts) });
      }
      return;
    }
    for (const message of batch.messages || []) {
      const attempts = Number.isSafeInteger(message.attempts) && message.attempts > 0 ? message.attempts : 1;
      message.retry({ delaySeconds: getRoboscopiaRetryDelaySeconds(attempts) });
    }
  },
};
