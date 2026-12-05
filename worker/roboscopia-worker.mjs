// Roboscopia-only Worker entry point. This is an activation-safe scaffold:
// the normal queue is deliberately held for retry until provider adapters and the
// Source Registry/robots authorizer are explicitly wired through the runtime factory.
import { RoboscopiaSpiderLedgerDO } from "../adapters/roboscopia-spider-ledger-do.mjs";
import {
  createRoboscopiaDeadLetterHandler,
  createRoboscopiaSpiderQueueHandler,
  getRoboscopiaRetryDelaySeconds,
} from "../adapters/roboscopia-spider-queue.mjs";

export { RoboscopiaSpiderLedgerDO };

export function createRoboscopiaWorkerQueueHandlers({
  providers,
  authorizeSource,
  now = () => Date.now(),
} = {}) {
  return {
    queue: createRoboscopiaSpiderQueueHandler({ providers, authorizeSource, now }),
    deadLetter: createRoboscopiaDeadLetterHandler({ now }),
  };
}

const deadLetterHandler = createRoboscopiaDeadLetterHandler();

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({
        service: "roboscopia-spider-worker",
        status: "scaffolded",
        queueBindingPresent: Boolean(env.ROBO_SPIDER_QUEUE),
        ledgerBindingPresent: Boolean(env.ROBO_SPIDER_LEDGER),
        crawlExecutionEnabled: false,
        reason: "Provider adapters and Source Registry/robots authorization are not configured.",
        catalogMutation: false,
      }, { headers: { "Cache-Control": "no-store" } });
    }
    return Response.json({ ok: false, code: "NOT_FOUND" }, { status: 404 });
  },

  async queue(batch, env) {
    if (batch.queue === "roboscopia-spider-dead-letter") {
      return deadLetterHandler(batch, env);
    }
    // Fail closed until a deployment explicitly composes verified providers and
    // the canonical source/robots authorizer via createRoboscopiaWorkerQueueHandlers.
    for (const message of batch.messages || []) {
      const attempts = Number.isSafeInteger(message.attempts) && message.attempts > 0
        ? message.attempts : 1;
      message.retry({ delaySeconds: getRoboscopiaRetryDelaySeconds(attempts) });
    }
  },
};
