import { createHash, createHmac } from "node:crypto";

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const TOOL_NAME = "parol6_extract_pdf";
const THREAD_PREFIX = "parol6-";
const MAX_JSON_BYTES = 32 * 1024;
const MAX_SSE_BYTES = 12 * 1024 * 1024 + 128 * 1024;
const REQUEST_TIMEOUT_MS = 90_000;
const PROCESS_CAPABILITY_TTL_SECONDS = 120;

function fail(code) {
  throw new Error(code);
}

function hash(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + canonicalJson(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

function createProcessCapability(decision, expected, ownerUserId, threadId, secret, nowSeconds, ttlSeconds) {
  if (!decision || decision.ok !== true || decision.status !== "APPROVED" ||
      decision.operation !== "PROCESS" || decision.sourceId !== expected.sourceId ||
      decision.evidence?.sourceId !== expected.sourceId ||
      decision.evidence?.documentId !== expected.documentId ||
      !ID.test(decision.decisionId || "") ||
      !Number.isSafeInteger(decision.evaluatedAt) || decision.evaluatedAt < 0 ||
      !Number.isSafeInteger(nowSeconds) || nowSeconds < 0 ||
      decision.evaluatedAt > nowSeconds + 5 || nowSeconds - decision.evaluatedAt > 60) {
    fail("PAROL6_LIVE_PROCESS_AUTHORIZATION_DENIED");
  }
  const payload = {
    schemaVersion: "1.1.0",
    operation: "PROCESS",
    status: "APPROVED",
    jobId: expected.jobId,
    sourceId: expected.sourceId,
    documentId: expected.documentId,
    sha256: expected.sha256.toLowerCase(),
    ownerUserId,
    deerflowThreadId: threadId,
    decisionId: decision.decisionId,
    evaluatedAt: decision.evaluatedAt,
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + ttlSeconds,
  };
  const signature = createHmac("sha256", secret).update(canonicalJson(payload), "utf8").digest("hex");
  return { payload, signature };
}

function validOwnerRecord(record, expected) {
  return record && record.jobId === expected.jobId &&
    ID.test(record.userId || "") &&
    record.workflowId === "parol6-document-v1" &&
    record.status === "running" &&
    record.sourceId === expected.sourceId &&
    record.documentId === expected.documentId &&
    typeof record.sha256 === "string" &&
    record.sha256.toLowerCase() === expected.sha256.toLowerCase();
}

function validateBaseUrl(value) {
  let url;
  try { url = new URL(value); } catch { fail("DEERFLOW_GATEWAY_URL_INVALID"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    fail("DEERFLOW_GATEWAY_URL_INVALID");
  }
  return url.origin;
}

async function readBoundedBody(response, limit, code) {
  if (!response.body || typeof response.body.getReader !== "function") fail(code);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        fail(code + "_LIMIT_EXCEEDED");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(all);
}

async function readJson(response, limit = MAX_JSON_BYTES) {
  const text = await readBoundedBody(response, limit, "DEERFLOW_GATEWAY_RESPONSE");
  try { return JSON.parse(text); } catch { fail("DEERFLOW_GATEWAY_JSON_INVALID"); }
}

function parseToolResult(content, expected) {
  if (typeof content !== "string") fail("DEERFLOW_PAROL6_TOOL_RESULT_INVALID");
  const marker = "---BEGIN_PAGE_NUMBERED_TEXT---\n";
  const markerIndex = content.indexOf(marker);
  if (markerIndex < 0 || content.indexOf(marker, markerIndex + marker.length) >= 0) {
    fail("DEERFLOW_PAROL6_TOOL_RESULT_FORMAT_INVALID");
  }
  const header = content.slice(0, markerIndex).trim().split(/\r?\n/);
  const fields = Object.create(null);
  for (const line of header) {
    const split = line.indexOf("=");
    if (split <= 0) fail("DEERFLOW_PAROL6_TOOL_RESULT_FORMAT_INVALID");
    const key = line.slice(0, split);
    if (Object.hasOwn(fields, key)) fail("DEERFLOW_PAROL6_TOOL_RESULT_FORMAT_INVALID");
    fields[key] = line.slice(split + 1);
  }
  if (fields.status !== "extracted" ||
      fields.job_id !== expected.jobId ||
      fields.source_id !== expected.sourceId ||
      fields.document_id !== expected.documentId ||
      fields.sha256 !== expected.sha256.toLowerCase() ||
      fields.pages !== String(expected.pageCount)) {
    fail("DEERFLOW_PAROL6_TOOL_RESULT_IDENTITY_MISMATCH");
  }
  const text = content.slice(markerIndex + marker.length).replace(/\s+$/, "");
  const pageNumbers = [...text.matchAll(/^\[PAGE (\d+)\]$/gm)].map(match => Number(match[1]));
  if (pageNumbers.length !== expected.pageCount ||
      pageNumbers.some((number, index) => number !== index + 1)) {
    fail("DEERFLOW_PAROL6_TOOL_RESULT_PAGE_SEQUENCE_INVALID");
  }
  return text;
}

function normalizeToolCall(call) {
  if (!call || typeof call !== "object") return null;
  let args = call.args;
  if (args === undefined && typeof call.function?.arguments === "string") {
    try { args = JSON.parse(call.function.arguments); } catch { return null; }
  }
  return {
    id: call.id || call.tool_call_id || null,
    name: call.name || call.function?.name || null,
    args,
  };
}

function consumeUpdateEvent(payload, state) {
  // "updates" carries complete node-state messages; "messages-tuple" carries
  // incremental AIMessageChunk tool-call pieces and is unsafe to parse as a
  // single complete call.
  const stack = [payload];
  let visited = 0;
  while (stack.length) {
    const value = stack.pop();
    if (!value || typeof value !== "object") continue;
    if (++visited > 200_000) fail("DEERFLOW_SSE_UPDATE_COMPLEXITY_LIMIT");
    if (Array.isArray(value)) {
      for (const item of value) stack.push(item);
      continue;
    }
    if (value.type === "ai" && Array.isArray(value.tool_calls)) {
      for (const raw of value.tool_calls) {
        const call = normalizeToolCall(raw);
        if (!call?.id || !call.name || !call.args ||
            typeof call.args !== "object" || Array.isArray(call.args)) {
          fail("DEERFLOW_PAROL6_TOOL_CALL_INVALID");
        }
        const signature = JSON.stringify(call);
        const previous = state.calls.get(call.id);
        if (previous && previous !== signature) fail("DEERFLOW_PAROL6_TOOL_CALL_CHANGED");
        state.calls.set(call.id, signature);
      }
    } else if (value.type === "tool") {
      if (value.name !== TOOL_NAME || typeof value.tool_call_id !== "string" ||
          typeof value.content !== "string") {
        fail("DEERFLOW_UNEXPECTED_TOOL_RESULT");
      }
      const previous = state.results.get(value.tool_call_id);
      if (previous !== undefined && previous !== value.content) {
        fail("DEERFLOW_PAROL6_TOOL_RESULT_CHANGED");
      }
      state.results.set(value.tool_call_id, value.content);
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== "response_metadata" && key !== "usage_metadata" &&
          key !== "additional_kwargs" && key !== "metadata") stack.push(child);
    }
  }
}

function processSseFrame(frame, state) {
  let eventName = "message";
  const data = [];
  for (const line of frame.split(/\r?\n/)) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) eventName = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
  }
  if (!data.length) return;
  let payload;
  try { payload = JSON.parse(data.join("\n")); } catch { fail("DEERFLOW_SSE_JSON_INVALID"); }
  if (eventName === "updates") consumeUpdateEvent(payload, state);
  else if (eventName === "error") fail("DEERFLOW_AGENT_RUN_STREAM_FAILED");
  else if (eventName === "gap") {
    if (!payload || payload.recovery !== "reload_durable_state") fail("DEERFLOW_AGENT_RUN_STREAM_FAILED");
    state.gap = true;
    state.ended = true;
  } else if (eventName === "end") state.ended = true;
}

async function consumeSse(response, signal) {
  if (!response.body || typeof response.body.getReader !== "function") fail("DEERFLOW_SSE_BODY_MISSING");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const state = { calls: new Map(), results: new Map(), ended: false, gap: false };
  let buffer = "";
  let totalBytes = 0;
  try {
    while (!state.ended) {
      if (signal.aborted) fail("DEERFLOW_AGENT_RUN_ABORTED");
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_SSE_BYTES) fail("DEERFLOW_SSE_LIMIT_EXCEEDED");
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const frame = buffer.slice(0, boundary);
        const separator = buffer.slice(boundary).match(/^\r?\n\r?\n/)[0];
        buffer = buffer.slice(boundary + separator.length);
        processSseFrame(frame, state);
        if (state.ended) break;
      }
    }
    if (!state.ended && buffer.trim()) processSseFrame(buffer, state);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock?.();
  }
  if (!state.ended) fail("DEERFLOW_AGENT_RUN_END_MISSING");
  if (state.gap) return { gap: true };
  if (state.calls.size !== 1 || state.results.size !== 1) {
    fail("DEERFLOW_PAROL6_TOOL_CALL_COUNT_INVALID");
  }
  const [[toolCallId, serializedCall]] = state.calls.entries();
  const call = JSON.parse(serializedCall);
  if (call.name !== TOOL_NAME || call.args.job_id === undefined ||
      Object.keys(call.args).length !== 1 || typeof call.args.job_id !== "string") {
    fail("DEERFLOW_PAROL6_TOOL_CALL_NOT_EXACT");
  }
  if (!state.results.has(toolCallId)) fail("DEERFLOW_PAROL6_TOOL_RESULT_MISSING");
  return { gap: false, toolContent: state.results.get(toolCallId) };
}

async function recoverToolResultFromThreadState(request, threadId, signal) {
  const response = await request("/api/langgraph/threads/" + encodeURIComponent(threadId) + "/state", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) fail("DEERFLOW_THREAD_STATE_RECOVERY_FAILED");
  const body = await readJson(response, MAX_SSE_BYTES);
  const messages = body?.values?.messages;
  if (!Array.isArray(messages)) fail("DEERFLOW_THREAD_STATE_RECOVERY_INVALID");
  const recovered = { calls: new Map(), results: new Map() };
  consumeUpdateEvent({ messages }, recovered);
  if (signal.aborted) fail("DEERFLOW_AGENT_RUN_ABORTED");
  if (recovered.calls.size !== 1 || recovered.results.size !== 1) {
    fail("DEERFLOW_THREAD_STATE_TOOL_RESULT_NOT_UNIQUE");
  }
  const [[toolCallId, serializedCall]] = recovered.calls.entries();
  const call = JSON.parse(serializedCall);
  if (call.name !== TOOL_NAME || call.args.job_id === undefined ||
      Object.keys(call.args).length !== 1 || typeof call.args.job_id !== "string" ||
      !recovered.results.has(toolCallId)) {
    fail("DEERFLOW_THREAD_STATE_TOOL_RESULT_MISMATCH");
  }
  return recovered.results.get(toolCallId);
}

/**
 * Call a fixed, operator-configured DeerFlow agent over its internal
 * Gateway API. The Gateway agent must expose only the PAROL6 extraction tool.
 * resolveJob is trusted server code: it obtains ownership and canonical job
 * identity from Roboscopia's durable registry; no caller supplies owner IDs.
 */
export function createDeerFlowGatewayPdfExtractor({
  gatewayUrl,
  internalToken,
  assistantId = "roboscopia-parol6-extractor",
  resolveJob,
  assertProcess,
  processCapabilitySecret,
  nowSeconds = () => Math.floor(Date.now() / 1000),
  capabilityTtlSeconds = PROCESS_CAPABILITY_TTL_SECONDS,
  fetchImpl = globalThis.fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  const origin = validateBaseUrl(gatewayUrl);
  if (typeof internalToken !== "string" || internalToken.length < 32 ||
      typeof processCapabilitySecret !== "string" || processCapabilitySecret.length < 32 ||
      typeof resolveJob !== "function" || typeof assertProcess !== "function" ||
      typeof nowSeconds !== "function" || typeof fetchImpl !== "function" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(assistantId) ||
      !Number.isSafeInteger(capabilityTtlSeconds) || capabilityTtlSeconds < 15 || capabilityTtlSeconds > 180 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 180_000) {
    throw new TypeError("DEERFLOW_GATEWAY_EXECUTOR_CONFIG_INVALID");
  }

  return async function extractPdfText(_pdfBytes, expected = {}) {
    if (!ID.test(expected.jobId || "") || !ID.test(expected.sourceId || "") ||
        !ID.test(expected.documentId || "") || !SHA256.test(expected.sha256 || "") ||
        !Number.isSafeInteger(expected.pageCount) || expected.pageCount < 1) {
      fail("DEERFLOW_PAROL6_EXPECTED_IDENTITY_INVALID");
    }
    if (expected.signal?.aborted) fail("DEERFLOW_AGENT_RUN_ABORTED");

    const owner = await resolveJob(expected.jobId);
    if (!validOwnerRecord(owner, expected)) fail("DEERFLOW_PAROL6_OWNER_OR_REGISTRY_MISMATCH");

    const threadDigest = hash([owner.userId, expected.jobId, expected.sourceId, expected.documentId, expected.sha256].join("\0"));
    const threadId = THREAD_PREFIX + threadDigest;
    const controller = new AbortController();
    const abort = () => controller.abort();
    expected.signal?.addEventListener("abort", abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const headers = {
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream",
      "X-DeerFlow-Internal-Token": internalToken,
      "X-DeerFlow-Owner-User-Id": owner.userId,
    };
    const request = async (path, init) => {
      let response;
      try {
        response = await fetchImpl(origin + path, {
          ...init, headers: { ...headers, ...(init.headers || {}) },
          signal: controller.signal, redirect: "error",
        });
      } catch {
        fail(timedOut ? "DEERFLOW_GATEWAY_TIMEOUT" :
          controller.signal.aborted ? "DEERFLOW_AGENT_RUN_ABORTED" : "DEERFLOW_GATEWAY_UNAVAILABLE");
      }
      return response;
    };

    try {
      const created = await request("/api/langgraph/threads", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: JSON.stringify({
          thread_id: threadId,
          assistant_id: assistantId,
          metadata: { roboscopia_workflow: "parol6-extraction" },
        }),
      });
      if (!created.ok) fail("DEERFLOW_THREAD_CREATE_FAILED");
      const thread = await readJson(created);
      if (thread.thread_id !== threadId) fail("DEERFLOW_THREAD_ID_MISMATCH");

      const liveDecision = await assertProcess({
        jobId: expected.jobId,
        sourceId: expected.sourceId,
        documentId: expected.documentId,
        sha256: expected.sha256,
        ownerUserId: owner.userId,
        threadId,
      });
      const issuedAt = nowSeconds();
      if (!Number.isSafeInteger(issuedAt)) fail("DEERFLOW_PROCESS_CAPABILITY_CLOCK_INVALID");
      const capability = createProcessCapability(
        liveDecision, expected, owner.userId, threadId, processCapabilitySecret,
        issuedAt, capabilityTtlSeconds,
      );
      // Keep retries for this exact job/document on the same Gateway run even
      // when a fresh PROCESS capability has a later issuedAt timestamp.
      const idempotencyKey = "roboscopia-parol6-" + hash([
        threadId, expected.jobId, expected.sourceId, expected.documentId,
        expected.sha256.toLowerCase(), "extract-v1",
      ].join("\\0"));
      const prompt = "Run the PAROL6 PDF extraction now. Call parol6_extract_pdf exactly once with the single argument job_id=" +
        expected.jobId + ". Do not call any other tool. Do not quote or summarize the PDF. Return no substitute result; the workflow accepts only the tool result.";
      const stream = await request("/api/langgraph/threads/" + encodeURIComponent(threadId) + "/runs/stream", {
        method: "POST",
        headers: {
          Accept: "text/event-stream",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          input: { messages: [{ role: "user", content: prompt }] },
          config: { context: { roboscopia_process_capability: capability } },
          stream_mode: ["updates"],
          multitask_strategy: "reject",
          on_disconnect: "continue",
        }),
      });
      if (!stream.ok) fail("DEERFLOW_AGENT_RUN_REJECTED");
      const contentType = stream.headers?.get?.("content-type") || "";
      if (!contentType.toLowerCase().includes("text/event-stream")) fail("DEERFLOW_AGENT_RUN_STREAM_TYPE_INVALID");
      let streamed;
      try {
        streamed = await consumeSse(stream, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) {
          fail(timedOut ? "DEERFLOW_GATEWAY_TIMEOUT" : "DEERFLOW_AGENT_RUN_ABORTED");
        }
        throw error;
      }
      const toolContent = streamed.gap
        ? await recoverToolResultFromThreadState(request, threadId, controller.signal)
        : streamed.toolContent;
      return parseToolResult(toolContent, expected);
    } finally {
      clearTimeout(timer);
      expected.signal?.removeEventListener("abort", abort);
    }
  };
}

export const DEERFLOW_GATEWAY_EXECUTOR_LIMITS = Object.freeze({
  requestTimeoutMs: REQUEST_TIMEOUT_MS,
  maxSseBytes: MAX_SSE_BYTES,
  maxJsonBytes: MAX_JSON_BYTES,
  toolName: TOOL_NAME,
  streamMode: "updates (complete node messages)",
  threadScope: "one deterministic owner/job/document thread",
});
