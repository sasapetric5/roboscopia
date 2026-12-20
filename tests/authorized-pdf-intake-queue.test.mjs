import test from "node:test";
import assert from "node:assert/strict";
import { createAuthorizedPdfIntakeQueueHandler, validateAuthorizedPdfIntakeMessage } from "../adapters/authorized-pdf-intake-queue.mjs";

const jobId = "123e4567-e89b-12d3-a456-426614174000";
const message = () => ({
  schemaVersion: 1,
  kind: "authorized_pdf_intake",
  jobId,
  candidate: { url: "https://cdn.example.com/manual.pdf", sourceId: "src-1234", robotsAllowed: true },
});
const queueMessage = body => ({
  body, attempts: 1, acked: false, retries: [],
  ack() { this.acked = true; },
  retry(options) { this.retries.push(options); },
});
const dependencies = overrides => ({
  execute: async () => ({ status: "held", handoff: { reasonCodes: ["DOWNLOAD_RIGHTS_MISSING"] } }),
  claimJob: async () => ({ ok: true, claimed: true, claimVersion: 1 }),
  commitResult: async () => ({ ok: true }),
  recordFailure: async () => true,
  now: () => "2026-12-20T00:00:00.000Z",
  ...overrides,
});

test("message schema accepts only exact HTTPS source candidates with robots clearance", () => {
  assert.equal(validateAuthorizedPdfIntakeMessage(message()), true);
  assert.equal(validateAuthorizedPdfIntakeMessage({ ...message(), candidate: { ...message().candidate, robotsAllowed: false } }), false);
  assert.equal(validateAuthorizedPdfIntakeMessage({ ...message(), candidate: { ...message().candidate, url: "http://cdn.example.com/manual.pdf" } }), false);
  assert.equal(validateAuthorizedPdfIntakeMessage({ ...message(), candidate: { ...message().candidate, extra: true } }), false);
  assert.equal(validateAuthorizedPdfIntakeMessage({ ...message(), extra: true }), false);
});

test("held rights candidate is committed without treating it as an error or publication", async () => {
  let executions = 0;
  let committed;
  const item = queueMessage(message());
  const handler = createAuthorizedPdfIntakeQueueHandler(dependencies({
    execute: async () => { executions++; return { status: "held", handoff: { reasonCodes: ["DOWNLOAD_RIGHTS_MISSING"] } }; },
    commitResult: async value => { committed = value; return { ok: true }; },
  }));
  await handler({ messages: [item] });
  assert.equal(executions, 1);
  assert.equal(item.acked, true);
  assert.equal(committed.status, "held");
  assert.deepEqual(committed.reasonCodes, ["DOWNLOAD_RIGHTS_MISSING"]);
  assert.equal(committed.publication, false);
  assert.equal(committed.catalogMutation, false);
});

test("bound-for-review result requires confirmed report persistence before terminal commit", async () => {
  let committed;
  const item = queueMessage(message());
  const handler = createAuthorizedPdfIntakeQueueHandler(dependencies({
    execute: async (_candidate, context) => {
      assert.equal(context.jobId, jobId);
      assert.equal(context.idempotencyKey, jobId);
      assert.equal(context.claimVersion, 7);
      return {
        status: "bound_for_review", persisted: true,
        report: { documentId: "doc-1", modelId: "model-1", acquisition: { sha256: "a".repeat(64) }, binding: { candidateCount: 3 } },
      };
    },
    claimJob: async () => ({ ok: true, claimed: true, claimVersion: 7 }),
    commitResult: async value => { committed = value; return true; },
  }));
  await handler({ messages: [item] });
  assert.equal(item.acked, true);
  assert.equal(committed.status, "completed");
  assert.equal(committed.documentSha256, "a".repeat(64));
  assert.equal(committed.candidateCount, 3);
  assert.equal(committed.factualVerification, false);
});

test("quarantined outcome is terminal only after its report is persisted", async () => {
  const item = queueMessage(message());
  let committed;
  const handler = createAuthorizedPdfIntakeQueueHandler(dependencies({
    execute: async () => ({ status: "quarantined", persisted: false }),
    commitResult: async value => { committed = value; return true; },
  }));
  await handler({ messages: [item] });
  assert.equal(item.acked, false);
  assert.equal(item.retries[0].delaySeconds, 30);
  assert.equal(committed, undefined);
});

test("active lease retries and terminal duplicate acknowledges without execution", async () => {
  let executions = 0;
  let claims = 0;
  const active = queueMessage(message());
  const terminal = queueMessage(message());
  const handler = createAuthorizedPdfIntakeQueueHandler(dependencies({
    execute: async () => { executions++; return { status: "held" }; },
    claimJob: async () => {
      claims++;
      return claims === 1
        ? { ok: true, claimed: false, terminal: false, retryAfterSeconds: 17 }
        : { ok: true, claimed: false, terminal: true };
    },
  }));
  await handler({ messages: [active] });
  await handler({ messages: [terminal] });
  assert.equal(active.retries[0].delaySeconds, 17);
  assert.equal(terminal.acked, true);
  assert.equal(executions, 0);
});

test("uncommittable result is recorded and retried rather than acknowledged", async () => {
  let failure;
  const item = queueMessage(message());
  const handler = createAuthorizedPdfIntakeQueueHandler(dependencies({
    execute: async () => ({ status: "bound_for_review", persisted: false }),
    recordFailure: async value => { failure = value; },
  }));
  await handler({ messages: [item] });
  assert.equal(item.acked, false);
  assert.equal(item.retries[0].delaySeconds, 30);
  assert.equal(failure.errorCode, "PDF_INTAKE_RESULT_NOT_COMMITTABLE");
});

test("execution exception records bounded error code and exponential retry", async () => {
  let failure;
  const item = queueMessage(message());
  item.attempts = 3;
  const handler = createAuthorizedPdfIntakeQueueHandler(dependencies({
    execute: async () => { const error = new Error("private detail"); error.code = "PARSER_UNAVAILABLE"; throw error; },
    recordFailure: async value => { failure = value; },
  }));
  await handler({ messages: [item] });
  assert.equal(failure.errorCode, "PARSER_UNAVAILABLE");
  assert.equal(item.retries[0].delaySeconds, 120);
  assert.equal(item.acked, false);
});
