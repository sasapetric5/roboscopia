import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createDeerFlowGatewayPdfExtractor } from "./parol6-gateway-executor.mjs";

const expected = {
  jobId: "parol6-job-17",
  sourceId: "source-parol6",
  documentId: "document-parol6",
  sha256: "a".repeat(64),
  pageCount: 2,
};

function toolStream(overrides = {}) {
  const call = {
    id: "call-parol6-1",
    name: "parol6_extract_pdf",
    args: { job_id: expected.jobId },
  };
  const content = [
    "status=extracted",
    "job_id=" + expected.jobId,
    "source_id=" + expected.sourceId,
    "document_id=" + expected.documentId,
    "sha256=" + expected.sha256,
    "pages=2",
    "---BEGIN_PAGE_NUMBERED_TEXT---",
    "[PAGE 1]",
    "PAROL6 page one",
    "[PAGE 2]",
    "PAROL6 page two",
  ].join("\n");
  const message = {
    type: "tool",
    name: overrides.resultName || "parol6_extract_pdf",
    tool_call_id: "call-parol6-1",
    content: overrides.content || content,
  };
  const ai = { type: "ai", tool_calls: [overrides.call || call] };
  const frames = [
    "event: updates\ndata: " + JSON.stringify({ agent: { messages: [ai] } }) + "\n\n",
    "event: updates\ndata: " + JSON.stringify({ tools: { messages: [message] } }) + "\n\n",
  ];
  if (overrides.end !== false) frames.push('event: end\ndata: {"status":"success"}\n\n');
  return frames.join("");
}

function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  return JSON.stringify(value);
}

function fixture({ sse = toolStream(), owner, expectedOverride, assertProcess, nowSeconds = () => 1798050000, stateMessages = [] } = {}) {
  const calls = [];
  const extractor = createDeerFlowGatewayPdfExtractor({
    gatewayUrl: "http://gateway.internal:2026",
    internalToken: "x".repeat(48),
    processCapabilitySecret: "p".repeat(48),
    assistantId: "roboscopia-parol6-extractor",
    nowSeconds,
    assertProcess: assertProcess || (async ({ sourceId, documentId }) => ({
      ok: true, status: "APPROVED", sourceId, operation: "PROCESS",
      evidence: { sourceId, documentId },
      decisionId: "parol6-grant-1", evaluatedAt: nowSeconds(),
    })),
    resolveJob: async jobId => {
      assert.equal(jobId, expected.jobId);
      return owner || {
        jobId,
        userId: "roboscopia-owner-7",
        workflowId: "parol6-document-v1",
        status: "running",
        sourceId: expected.sourceId,
        documentId: expected.documentId,
        sha256: expected.sha256,
      };
    },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith("/api/langgraph/threads")) {
        const body = JSON.parse(init.body);
        return new Response(JSON.stringify({ thread_id: body.thread_id }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (String(url).includes("/runs/stream")) {
        return new Response(sse, {
          status: 200, headers: { "Content-Type": "text/event-stream" },
        });
      }
      if (init.method === "GET" && String(url).endsWith("/state")) {
        return new Response(JSON.stringify({ values: { messages: stateMessages } }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error("unexpected URL");
    },
  });
  return {
    calls,
    run: () => extractor(new Uint8Array([1, 2, 3]), expectedOverride || expected),
  };
}

test("Gateway executor uses trusted owner, deterministic thread, idempotent run and exact tool result", async () => {
  let clock = 1798050000;
  const f = fixture({ nowSeconds: () => clock++ });
  const result = await f.run();
  assert.match(result, /^\[PAGE 1\]\nPAROL6 page one\n\[PAGE 2\]\nPAROL6 page two$/);
  assert.equal(f.calls.length, 2);
  const threadRequest = f.calls[0];
  const threadBody = JSON.parse(threadRequest.init.body);
  assert.match(threadBody.thread_id, /^parol6-[a-f0-9]{64}$/);
  assert.equal(threadBody.assistant_id, "roboscopia-parol6-extractor");
  assert.equal(threadRequest.init.headers["X-DeerFlow-Internal-Token"], "x".repeat(48));
  assert.equal(threadRequest.init.headers["X-DeerFlow-Owner-User-Id"], "roboscopia-owner-7");

  const runRequest = f.calls[1];
  assert.match(runRequest.url, new RegExp("/threads/" + threadBody.thread_id + "/runs/stream$"));
  assert.match(runRequest.init.headers["Idempotency-Key"], /^roboscopia-parol6-[a-f0-9]{64}$/);
  const runBody = JSON.parse(runRequest.init.body);
  assert.deepEqual(runBody.stream_mode, ["updates"]);
  assert.match(runBody.input.messages[0].content, new RegExp(expected.jobId));
  assert.equal(runBody.input.messages[0].content.includes("PDF page one"), false);
  assert.equal(runRequest.init.redirect, "error");
  const capability = runBody.config.context.roboscopia_process_capability;
  assert.equal(capability.payload.jobId, expected.jobId);
  assert.equal(capability.payload.sourceId, expected.sourceId);
  assert.equal(capability.payload.documentId, expected.documentId);
  assert.equal(capability.payload.sha256, expected.sha256);
  assert.equal(capability.payload.ownerUserId, "roboscopia-owner-7");
  assert.equal(capability.payload.deerflowThreadId, threadBody.thread_id);
  assert.equal(capability.payload.operation, "PROCESS");
  assert.equal(capability.payload.status, "APPROVED");
  assert.equal(capability.payload.expiresAt - capability.payload.issuedAt, 120);
  assert.equal(capability.signature, createHmac("sha256", "p".repeat(48))
    .update(canonicalJson(capability.payload), "utf8").digest("hex"));

  await f.run();
  const retryThreadBody = JSON.parse(f.calls[2].init.body);
  const retryRun = f.calls[3];
  assert.equal(retryThreadBody.thread_id, threadBody.thread_id);
  assert.equal(retryRun.init.headers["Idempotency-Key"], runRequest.init.headers["Idempotency-Key"]);
  const retryCapability = JSON.parse(retryRun.init.body).config.context.roboscopia_process_capability;
  assert.notEqual(retryCapability.payload.issuedAt, capability.payload.issuedAt);
});

test("Gateway executor rejects a resolver record that does not match the registered document", async () => {
  const f = fixture({ owner: {
    jobId: expected.jobId,
    userId: "roboscopia-owner-7",
    workflowId: "parol6-document-v1",
    status: "running",
    sourceId: "wrong-source",
    documentId: expected.documentId,
    sha256: expected.sha256,
  } });
  await assert.rejects(f.run(), /DEERFLOW_PAROL6_OWNER_OR_REGISTRY_MISMATCH/);
  assert.equal(f.calls.length, 0);
});

test("Gateway executor rejects a different tool and never accepts an assistant-written substitute", async () => {
  const f = fixture({ sse: toolStream({ call: {
    id: "call-parol6-1", name: "bash", args: { cmd: "echo unsafe" },
  } }) });
  await assert.rejects(f.run(), /DEERFLOW_PAROL6_TOOL_CALL_NOT_EXACT/);
});

test("Gateway executor rejects missing run end and mismatched extraction identity", async () => {
  const noEnd = fixture({ sse: toolStream({ end: false }) });
  await assert.rejects(noEnd.run(), /DEERFLOW_AGENT_RUN_END_MISSING/);

  const badToolContent = [
    "status=extracted",
    "job_id=" + expected.jobId,
    "source_id=" + expected.sourceId,
    "document_id=" + expected.documentId,
    "sha256=" + "b".repeat(64),
    "pages=2",
    "---BEGIN_PAGE_NUMBERED_TEXT---",
    "[PAGE 1]",
    "PAROL6 page one",
    "[PAGE 2]",
    "PAROL6 page two",
  ].join("\n");
  const badContent = toolStream({ content: badToolContent });
  const badIdentity = fixture({ sse: badContent });
  await assert.rejects(badIdentity.run(), /DEERFLOW_PAROL6_TOOL_RESULT_IDENTITY_MISMATCH/);
});

test("Gateway executor rejects extra pages, extra tool calls, and untrusted owner identity", async () => {
  const extraCall = fixture({ sse: toolStream({ call: {
    id: "call-parol6-1", name: "parol6_extract_pdf",
    args: { job_id: expected.jobId, path: "/etc/passwd" },
  } }) });
  await assert.rejects(extraCall.run(), /DEERFLOW_PAROL6_TOOL_CALL_NOT_EXACT/);

  const badOwner = fixture({ owner: {
    jobId: expected.jobId, userId: "../admin", workflowId: "parol6-document-v1",
    status: "running", sourceId: expected.sourceId,
    documentId: expected.documentId, sha256: expected.sha256,
  } });
  await assert.rejects(badOwner.run(), /DEERFLOW_PAROL6_OWNER_OR_REGISTRY_MISMATCH/);
});


test("Gateway executor rejects a non-PAROL6 or non-running registry job", async () => {
  for (const owner of [
    { jobId: expected.jobId, userId: "owner-1", workflowId: "other-workflow",
      status: "running", sourceId: expected.sourceId, documentId: expected.documentId, sha256: expected.sha256 },
    { jobId: expected.jobId, userId: "owner-1", workflowId: "parol6-document-v1",
      status: "completed", sourceId: expected.sourceId, documentId: expected.documentId, sha256: expected.sha256 },
  ]) {
    const f = fixture({ owner });
    await assert.rejects(f.run(), /DEERFLOW_PAROL6_OWNER_OR_REGISTRY_MISMATCH/);
    assert.equal(f.calls.length, 0);
  }
});

test("Gateway executor refuses live Rights Engine denial and stale decisions", async () => {
  const denied = fixture({ assertProcess: async () => ({ ok: false, code: "PROCESS_REVOKED" }) });
  await assert.rejects(denied.run(), /PAROL6_LIVE_PROCESS_AUTHORIZATION_DENIED/);
  assert.equal(denied.calls.length, 1);

  const stale = fixture({ assertProcess: async ({ sourceId, documentId }) => ({
    ok: true, status: "APPROVED", sourceId, operation: "PROCESS",
    evidence: { sourceId, documentId },
    decisionId: "parol6-grant-1", evaluatedAt: 1798050000 - 61,
  }) });
  await assert.rejects(stale.run(), /PAROL6_LIVE_PROCESS_AUTHORIZATION_DENIED/);
  assert.equal(stale.calls.length, 1);
});



test("Gateway executor rejects a PROCESS decision for another document or a non-approved status", async () => {
  const wrongDocument = fixture({ assertProcess: async ({ sourceId }) => ({
    ok: true, status: "APPROVED", sourceId, operation: "PROCESS",
    evidence: { sourceId, documentId: "another-document" },
    decisionId: "parol6-grant-1", evaluatedAt: 1798050000,
  }) });
  await assert.rejects(wrongDocument.run(), /PAROL6_LIVE_PROCESS_AUTHORIZATION_DENIED/);

  const restricted = fixture({ assertProcess: async ({ sourceId, documentId }) => ({
    ok: true, status: "RESTRICTED", sourceId, operation: "PROCESS",
    evidence: { sourceId, documentId },
    decisionId: "parol6-grant-1", evaluatedAt: 1798050000,
  }) });
  await assert.rejects(restricted.run(), /PAROL6_LIVE_PROCESS_AUTHORIZATION_DENIED/);
});

test("Gateway executor recovers a replay gap from owner-scoped durable thread state", async () => {
  const gap = 'event: gap\ndata: {"code":"stream_replay_gap","recovery":"reload_durable_state"}\n\n';
  const fullContent = [
    "status=extracted", "job_id=" + expected.jobId, "source_id=" + expected.sourceId,
    "document_id=" + expected.documentId, "sha256=" + expected.sha256, "pages=2",
    "---BEGIN_PAGE_NUMBERED_TEXT---", "[PAGE 1]", "PAROL6 page one",
    "[PAGE 2]", "PAROL6 page two",
  ].join("\n");
  const messages = [
    { type: "ai", tool_calls: [{
      id: "call-parol6-1", name: "parol6_extract_pdf", args: { job_id: expected.jobId },
    }] },
    { type: "tool", name: "parol6_extract_pdf", tool_call_id: "call-parol6-1", content: fullContent },
  ];
  const f = fixture({ sse: gap, stateMessages: messages });
  const result = await f.run();
  assert.match(result, /^\[PAGE 1\]\nPAROL6 page one\n\[PAGE 2\]\nPAROL6 page two$/);
  assert.equal(f.calls.length, 3);
  assert.match(f.calls[2].url, /\/threads\/parol6-[a-f0-9]{64}\/state$/);
  assert.equal(f.calls[2].init.method, "GET");
});

test("Gateway executor rejects a replay gap when durable state lacks the exact tool result", async () => {
  const gap = 'event: gap\ndata: {"code":"stream_replay_gap","recovery":"reload_durable_state"}\n\n';
  const f = fixture({ sse: gap, stateMessages: [] });
  await assert.rejects(f.run(), /DEERFLOW_THREAD_STATE_TOOL_RESULT_NOT_UNIQUE/);
});
