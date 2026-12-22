import { createWorkerAuthorizedPdfIntakeExecutor } from "./authorized-pdf-intake-executor.mjs";
import { executeWithPdfRangeIntegrity } from "./pdf-range-intake-integration.mjs";
import { validateAuthorizedPdfIntakeMessage } from "../adapters/authorized-pdf-intake-queue.mjs";

const validMessage = body => validateAuthorizedPdfIntakeMessage(body);

async function post(stub, path, body) {
  const response = await stub.fetch("https://roboscopia-ledger.internal" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok || data?.ok !== true) throw Object.assign(new Error(data?.code || "PDF_LEDGER_WRITE_FAILED"), { code: data?.code });
  return data;
}

function ledger(env, jobId) {
  const ns = env?.ROBO_SPIDER_LEDGER;
  if (!ns || typeof ns.idFromName !== "function" || typeof ns.get !== "function") throw new Error("ROBO_SPIDER_LEDGER_UNAVAILABLE");
  return ns.get(ns.idFromName("job:" + jobId));
}

export async function handleAuthorizedPdfIntakeQueue(batch, {
  env, sourceRegistry, documentRegistry, fetchImpl = fetch,
  parser, rangeParser, now = () => new Date().toISOString(),
} = {}) {
  const executeFor = (stub, jobId, transportGuard) => createWorkerAuthorizedPdfIntakeExecutor({
    sourceRegistry, documentRegistry,
    fetchImpl: async (url, init = {}) => {
      const requestUrl = typeof url === "string" ? url : url?.toString();
      if (transportGuard.url === requestUrl && !init.headers?.range) {
        const headers = new Headers(init.headers || {});
        if (transportGuard.validatorType === "etag") headers.set("if-match", transportGuard.validator);
        else headers.set("if-unmodified-since", transportGuard.validator);
        const response = await fetchImpl(url, { ...init, headers, redirect: "manual" });
        const currentValidator = transportGuard.validatorType === "etag"
          ? response.headers.get("etag") : response.headers.get("last-modified");
        if (response.status !== 200 || (response.url && response.url !== requestUrl) ||
            currentValidator !== transportGuard.validator) {
          try { await response.body?.cancel?.(); } catch {}
          throw Object.assign(new Error("PDF_REPRESENTATION_CHANGED"), { code: "PDF_REPRESENTATION_CHANGED" });
        }
        return response;
      }
      return fetchImpl(url, init);
    },
    parser, now,
    persistReport: async report => {
      await post(stub, "/job/pdf-intake-report", {
        jobId, claimVersion: report.claimVersion, report,
      });
      return true;
    },
    persistIntelligenceBatch: async (batch, context) => {
      await post(stub, "/job/pdf-intelligence-batch", {
        jobId, claimVersion: context.claimVersion, batch,
      });
      return true;
    },
  });
  for (const message of batch?.messages || []) {
    const body = message?.body;
    if (!validMessage(body)) { message.ack(); continue; }
    const stub = ledger(env, body.jobId);
    let claim;
    try {
      claim = await post(stub, "/job/pdf-intake-claim", { jobId: body.jobId, now: Date.now() });
    } catch {
      message.retry({ delaySeconds: 30 });
      continue;
    }
    if (claim.claimed !== true) {
      if (claim.terminal === true) message.ack();
      else message.retry({ delaySeconds: Math.max(1, claim.retryAfterSeconds || 30) });
      continue;
    }
    const state = claim.state;
    const transportGuard = {};
    const execute = executeFor(stub, body.jobId, transportGuard);
    const context = { jobId: body.jobId, claimVersion: claim.claimVersion };
    try {
      const result = await executeWithPdfRangeIntegrity({
        candidate: body.candidate, context, sourceRegistry, documentRegistry, fetchImpl,
        getIntegrityManifest: async () =>
          (await post(stub, "/job/pdf-integrity-manifest-get", { jobId: body.jobId })).manifest ?? null,
        persistIntegrityManifest: async manifest => {
          await post(stub, "/job/pdf-integrity-manifest", {
            jobId: body.jobId, claimVersion: manifest.claimVersion, manifest,
          });
          return true;
        },
        onCapabilityProbed: capability => Object.assign(transportGuard, capability),
        rangeParser, now,
        executeBoundedIntake: execute,
      });
      const report = result.report || {};
      const held = result.status === "held";
      const summary = {
        schemaVersion: 1, jobId: body.jobId,
        status: held ? "held" : "completed",
        sourceId: state.sourceId, documentId: state.documentId,
        modelId: typeof report.modelId === "string" ? report.modelId : null,
        documentSha256: typeof report.documentSha256 === "string" ? report.documentSha256 : null,
        candidateCount: Number.isSafeInteger(report.candidateCount) ? report.candidateCount : 0,
        intelligenceBatchCount: Number.isSafeInteger(report.intelligenceBatchCount) ? report.intelligenceBatchCount : 0,
        reasonCodes: Array.isArray(result.handoff?.reasonCodes) ? result.handoff.reasonCodes.slice(0, 20) : [],
        generatedAt: now(), reportPersisted: result.persisted === true,
        publication: false, catalogMutation: false, factualVerification: false,
      };
      await post(stub, "/job/pdf-intake-result", {
        jobId: body.jobId, claimVersion: claim.claimVersion, summary, now: Date.now(),
      });
      message.ack();
    } catch (error) {
      message.retry({ delaySeconds: Number.isSafeInteger(message.attempts) && message.attempts > 1
        ? Math.min(900, 30 * (2 ** Math.min(message.attempts - 1, 5))) : 30 });
    }
  }
}
