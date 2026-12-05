// Roboscopia-only Spider Queue producer/consumer.
// It intentionally does not import CEOAI allowlists, quota constants or bindings.
import { startRoboscopiaCrawl } from "./crawler-provider-router.mjs";

const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function safeSeedUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !host.includes(".") || host === "localhost" ||
        /^(?:127\.|10\.|192\.168\.|169\.254\.)/.test(host) ||
        /\.(?:localhost|local|lan|home|internal|test|invalid|onion|arpa)$/.test(host) ||
        host.startsWith("[") || /^\d+(?:\.\d+){0,3}$/.test(host)) return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/(?:token|key|auth|session|password|secret|signature|sig|cookie)/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    return url.toString();
  } catch { return null; }
}

function ledgerStub(env, name) {
  const ns = env?.ROBO_SPIDER_LEDGER;
  if (!ns || typeof ns.idFromName !== "function" || typeof ns.get !== "function") return null;
  return ns.get(ns.idFromName(name));
}

async function ledgerCall(stub, path, input) {
  const response = await stub.fetch("https://roboscopia-ledger.internal" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  let data;
  try { data = await response.json(); } catch { throw new Error("ROBO_LEDGER_INVALID_RESPONSE"); }
  if (!response.ok || data?.ok !== true) throw new Error(data?.code || "ROBO_LEDGER_REQUEST_FAILED");
  return data;
}

export async function enqueueRoboscopiaCrawl(env, {
  url, jobId = crypto.randomUUID(), pageLimit = 10, depth = 1, now = Date.now(),
} = {}) {
  if (!env?.ROBO_SPIDER_QUEUE || typeof env.ROBO_SPIDER_QUEUE.send !== "function") {
    return { ok: false, code: "ROBO_SPIDER_QUEUE_UNAVAILABLE" };
  }
  const safeUrl = safeSeedUrl(url);
  if (!safeUrl) return { ok: false, code: "CRAWL_URL_REJECTED" };
  if (!JOB_ID.test(jobId) || !Number.isSafeInteger(pageLimit) || pageLimit < 1 || pageLimit > 20 ||
      !Number.isSafeInteger(depth) || depth < 0 || depth > 2 || !Number.isSafeInteger(now) || now < 0) {
    return { ok: false, code: "INVALID_ROBOSCOPIA_CRAWL_REQUEST" };
  }
  const stub = ledgerStub(env, "job:" + jobId);
  if (!stub) return { ok: false, code: "ROBO_SPIDER_LEDGER_UNAVAILABLE" };
  try {
    const claimed = await ledgerCall(stub, "/job/claim", { jobId, url: safeUrl, pageLimit, depth, now });
    if (claimed.duplicate && claimed.state.status !== "queued") return { ok: true, duplicate: true, jobId, status: claimed.state.status };
    if (claimed.duplicate && claimed.state.queueEnqueued === true) return { ok: true, duplicate: true, jobId, status: "queued" };
    await env.ROBO_SPIDER_QUEUE.send({
      schemaVersion: 1, kind: "start", jobId, url: safeUrl, pageLimit, depth, queuedAt: now,
    });
    await ledgerCall(stub, "/job/mark-enqueued", { jobId, now });
    return { ok: true, duplicate: Boolean(claimed.duplicate), requeued: Boolean(claimed.duplicate), jobId, status: "queued" };
  } catch {
    return { ok: false, code: "ROBO_SPIDER_ENQUEUE_FAILED" };
  }
}

export async function getRoboscopiaCrawlJob(env, jobId) {
  if (!JOB_ID.test(jobId || "")) return { ok: false, code: "INVALID_ROBOSCOPIA_JOB_ID" };
  const stub = ledgerStub(env, "job:" + jobId);
  if (!stub) return { ok: false, code: "ROBO_SPIDER_LEDGER_UNAVAILABLE" };
  try {
    const result = await ledgerCall(stub, "/job/get", { jobId });
    return result.state ? { ok: true, state: result.state } : { ok: false, code: "ROBO_SPIDER_JOB_NOT_FOUND" };
  } catch { return { ok: false, code: "ROBO_SPIDER_LEDGER_UNAVAILABLE" }; }
}

function quotaStoreFor(env, now) {
  return {
    async claim(providerId, date, jobId, dailyLimit) {
      const stub = ledgerStub(env, "quota:" + providerId + ":" + date);
      if (!stub) throw new Error("ROBO_SPIDER_LEDGER_UNAVAILABLE");
      return ledgerCall(stub, "/quota/claim", {
        providerId, date, jobId, dailyLimit, now: now(),
      });
    },
  };
}

function validQueueMessage(body) {
  return plain(body) && body.schemaVersion === 1 && body.kind === "start" &&
    JOB_ID.test(body.jobId || "") && safeSeedUrl(body.url) === body.url &&
    Number.isSafeInteger(body.pageLimit) && body.pageLimit >= 1 && body.pageLimit <= 20 &&
    Number.isSafeInteger(body.depth) && body.depth >= 0 && body.depth <= 2 &&
    Number.isSafeInteger(body.queuedAt) &&
    Object.keys(body).every(key => ["schemaVersion", "kind", "jobId", "url", "pageLimit", "depth", "queuedAt"].includes(key));
}

/**
 * authorizeSource must resolve the seed URL to a canonical Source Registry record and
 * explicitly confirm verified authority, automatedAccessPermitted and robots policy.
 * Missing/ambiguous authorization fails closed before any provider request.
 */
export function createRoboscopiaSpiderQueueHandler({
  providers = [], authorizeSource, now = () => Date.now(),
} = {}) {
  if (typeof authorizeSource !== "function") throw new TypeError("ROBO_CRAWL_SOURCE_AUTHORIZER_REQUIRED");
  return async function queue(batch, env) {
    for (const message of batch.messages || []) {
      const body = message.body;
      if (!validQueueMessage(body)) { message.ack(); continue; }
      const jobStub = ledgerStub(env, "job:" + body.jobId);
      if (!jobStub) { message.retry({ delaySeconds: 60 }); continue; }

      let state;
      try {
        const found = await ledgerCall(jobStub, "/job/get", { jobId: body.jobId });
        state = found.state;
      } catch { message.retry({ delaySeconds: 60 }); continue; }
      if (!state || state.url !== body.url || state.pageLimit !== body.pageLimit || state.depth !== body.depth) {
        message.ack();
        continue;
      }
      // A replay after a possible provider start is never allowed to submit another crawl.
      if (state.status !== "queued") {
        if (state.status === "starting") {
          try {
            await ledgerCall(jobStub, "/job/transition", {
              jobId: body.jobId, status: "start_unknown", errorCode: "QUEUE_REDELIVERY_AFTER_START",
              now: now(),
            });
          } catch { message.retry({ delaySeconds: 60 }); continue; }
        }
        message.ack();
        continue;
      }

      let authorization;
      try { authorization = await authorizeSource({ url: body.url, jobId: body.jobId }); }
      catch { authorization = null; }
      if (!authorization || authorization.allowed !== true || !authorization.sourceId) {
        try {
          await ledgerCall(jobStub, "/job/transition", {
            jobId: body.jobId, status: "failed", errorCode: "SOURCE_RIGHTS_OR_AUTHORITY_NOT_CLEARED",
            now: now(),
          });
          message.ack();
        } catch { message.retry({ delaySeconds: 60 }); }
        continue;
      }

      try {
        await ledgerCall(jobStub, "/job/transition", { jobId: body.jobId, status: "starting", now: now() });
      } catch { message.retry({ delaySeconds: 60 }); continue; }

      const started = await startRoboscopiaCrawl({
        url: body.url, jobId: body.jobId, pageLimit: body.pageLimit, depth: body.depth,
        providers, quotaStore: quotaStoreFor(env, now), now,
      });
      try {
        if (started.ok) {
          await ledgerCall(jobStub, "/job/transition", {
            jobId: body.jobId, status: "running", providerId: started.providerId,
            providerJobId: started.providerJobId, now: now(),
          });
        } else if (started.code === "CRAWL_START_OUTCOME_UNKNOWN") {
          await ledgerCall(jobStub, "/job/transition", {
            jobId: body.jobId, status: "start_unknown", errorCode: started.code, now: now(),
          });
        } else {
          const errorCode = /^[A-Z][A-Z0-9_]{0,63}$/.test(started.code || "")
            ? started.code : "CRAWL_START_FAILED";
          await ledgerCall(jobStub, "/job/transition", {
            jobId: body.jobId, status: "failed", errorCode, now: now(),
          });
        }
        message.ack();
      } catch {
        // If a provider may already have accepted the request, the next delivery observes
        // "starting" and changes it to start_unknown instead of starting a duplicate crawl.
        message.retry({ delaySeconds: 60 });
      }
    }
  };
}
