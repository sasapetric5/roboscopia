import { createParol6DeerFlowServices } from "../integrations/deerflow/parol6-service-adapter.mjs";
import { createParol6CloudflareDispatcher } from "./parol6-queue.mjs";
import database from "../data/robots.json" with { type: "json" };
import evidencePackage from "../data/evidence-packages/source-robotics-parol6-release1-2026-a.json" with { type: "json" };
import { createParol6ProcessGate } from "./parol6-source-gate.mjs";

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function ledger(env, name) {
  const namespace = env?.ROBO_SPIDER_LEDGER;
  if (!namespace || typeof namespace.idFromName !== "function" || typeof namespace.get !== "function") {
    throw new Error("ROBO_SPIDER_LEDGER_UNAVAILABLE");
  }
  return namespace.get(namespace.idFromName(name));
}

async function post(stub, path, body) {
  const response = await stub.fetch("https://roboscopia-ledger.internal" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  let result;
  try { result = await response.json(); } catch { throw new Error("PAROL6_LEDGER_INVALID_RESPONSE"); }
  if (!response.ok || result?.ok !== true) {
    throw Object.assign(new Error(result?.code || "PAROL6_LEDGER_REQUEST_FAILED"), { status: response.status });
  }
  return result;
}

/**
 * Concrete DeerFlow service composition for the existing Cloudflare Queue and
 * Durable Object. No Worker route is activated by importing this module.
 */
export function createParol6CloudflareServices({ env, sourceGate, now = () => Date.now() } = {}) {
  if (!env || (sourceGate !== undefined && typeof sourceGate?.assertProcessAllowed !== "function") || typeof now !== "function") {
    throw new TypeError("PAROL6_CLOUDFLARE_SERVICES_DEPENDENCIES_REQUIRED");
  }

  const trustedSourceGate = sourceGate || createParol6ProcessGate({
    evidencePackage, database, now: () => new Date(now()).toISOString(),
  });

  const registry = Object.freeze({
    async create(input) {
      if (!input || !ID.test(input.jobId || "") || !ID.test(input.sourceId || "") ||
          !ID.test(input.idempotencyKey || "") || input.workflowId !== "parol6-document-v1" ||
          !input.principal || input.principal.authenticated !== true ||
          !ID.test(input.principal.userId || "") || !ID.test(input.principal.threadId || "") ||
          !Number.isSafeInteger(input.createdAt) || input.createdAt < 0) {
        return { ok: false, code: "INVALID_PAROL6_REGISTRY_CREATE" };
      }
      try {
        const identity = {
          jobId: input.jobId, sourceId: input.sourceId, workflowId: input.workflowId,
          idempotencyKey: input.idempotencyKey,
          userId: input.principal.userId, threadId: input.principal.threadId,
          now: input.createdAt,
        };
        const reservation = await post(ledger(env, "parol6-idempotency-index"),
          "/job/parol6-idempotency-reserve", identity);
        const created = await post(ledger(env, "job:" + input.jobId), "/job/parol6-create", identity);
        return {
          ok: true,
          duplicate: reservation.duplicate === true || created.duplicate === true,
          job: created.state,
        };
      } catch (error) {
        return { ok: false, code: error?.message || "PAROL6_JOB_CREATE_FAILED" };
      }
    },
    async get(jobId) {
      if (!ID.test(jobId || "")) return { ok: false, code: "INVALID_JOB_ID" };
      try {
        const result = await post(ledger(env, "job:" + jobId), "/job/parol6-worker-get", { jobId });
        return { ok: true, job: result.state };
      } catch (error) {
        return { ok: false, code: error?.status === 404 ? "JOB_NOT_FOUND" : "PAROL6_REGISTRY_UNAVAILABLE" };
      }
    },
  });

  const ownership = Object.freeze({
    async bindIfAbsent({ jobId, owner } = {}) {
      if (!ID.test(jobId || "") || !owner || !ID.test(owner.userId || "") || !ID.test(owner.threadId || "")) {
        return { ok: false };
      }
      try {
        await post(ledger(env, "job:" + jobId), "/job/parol6-get", {
          jobId, userId: owner.userId, threadId: owner.threadId,
        });
        return { ok: true, owner: { userId: owner.userId, threadId: owner.threadId } };
      } catch { return { ok: false }; }
    },
    async assertOwner({ jobId, owner } = {}) {
      const result = await this.bindIfAbsent({ jobId, owner });
      return { ok: result.ok === true };
    },
  });

  const dispatcher = createParol6CloudflareDispatcher({ env, sourceGate: trustedSourceGate, now });
  return createParol6DeerFlowServices({ sourceGate: trustedSourceGate, registry, ownership, dispatcher, now });
}
