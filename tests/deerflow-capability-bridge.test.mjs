import test from "node:test";
import assert from "node:assert/strict";
import { Parol6JobRegistry } from "../adapters/parol6-job-registry.mjs";
import {
  createDeerFlowCapabilityBridge,
  DEERFLOW_BRIDGE_PROTOCOL,
} from "../integrations/deerflow/capability-bridge.mjs";

const principal = Object.freeze({
  authenticated: true,
  userId: "pilot-user",
  threadId: "parol6-thread-1",
});

function request(operation, input, requestId = "req-1") {
  return {
    protocol: DEERFLOW_BRIDGE_PROTOCOL,
    requestId,
    operation,
    input,
  };
}

function services(overrides = {}) {
  const calls = [];
  const base = {
    catalog: { async getRecord(args) { calls.push(["catalog", args]); return { id: args.entityId }; } },
    sources: { async getSource(args) { calls.push(["source", args]); return { sourceId: args.sourceId }; } },
    evidence: { async getForEntity(args) { calls.push(["evidence", args]); return { claims: [] }; } },
    parol6: {
      async submit(args) { calls.push(["submit", args]); return { ok: true, jobId: args.jobId, status: "queued", publicationPerformed: false, catalogMutated: false }; },
      async getStatus(args) { calls.push(["status", args]); return { jobId: args.jobId, status: "running" }; },
    },
  };
  return {
    calls,
    value: {
      catalog: { ...base.catalog, ...(overrides.catalog || {}) },
      sources: { ...base.sources, ...(overrides.sources || {}) },
      evidence: { ...base.evidence, ...(overrides.evidence || {}) },
      parol6: { ...base.parol6, ...(overrides.parol6 || {}) },
    },
  };
}

test("bridge exposes only the narrow read and guarded PAROL6 capabilities", async () => {
  const deps = services();
  const bridge = createDeerFlowCapabilityBridge(deps.value);
  const operations = [
    request("catalog.read", { entityType: "robot", entityId: "spot" }),
    request("source.read", { sourceId: "source-parol6" }),
    request("evidence.read", { entityType: "robot", entityId: "spot" }),
    request("parol6.submit", { jobId: "job-1", sourceId: "source-parol6" }),
    request("parol6.status", { jobId: "job-1" }),
  ];
  for (const item of operations) {
    const result = await bridge.handle(item, { principal });
    assert.equal(result.ok, true);
    assert.equal(result.policy.catalogWrite, false);
    assert.equal(result.policy.evidenceApproval, false);
    assert.equal(result.policy.rightsDecision, false);
    assert.equal(result.policy.publication, false);
    assert.equal(result.policy.deployment, false);
  }
  assert.equal(deps.calls.length, 5);
  for (const [, args] of deps.calls) {
    assert.deepEqual(args.principal, { userId: principal.userId, threadId: principal.threadId });
  }
});

test("bridge rejects missing or untrusted principal before invoking services", async () => {
  const deps = services();
  const bridge = createDeerFlowCapabilityBridge(deps.value);
  const result = await bridge.handle(
    request("catalog.read", { entityType: "robot", entityId: "spot" }),
    { principal: { authenticated: false, userId: "pilot-user", threadId: "parol6-thread-1" } },
  );
  assert.equal(result.code, "AUTHENTICATED_PRINCIPAL_REQUIRED");
  assert.equal(deps.calls.length, 0);
});

test("request body cannot spoof user or thread identity", async () => {
  const deps = services();
  const bridge = createDeerFlowCapabilityBridge(deps.value);
  const result = await bridge.handle({
    ...request("catalog.read", { entityType: "robot", entityId: "spot" }),
    userId: "attacker",
  }, { principal });
  assert.equal(result.code, "INVALID_REQUEST_SHAPE");
  assert.equal(deps.calls.length, 0);
});

test("unknown operations and arbitrary execution capabilities fail closed", async () => {
  const deps = services();
  const bridge = createDeerFlowCapabilityBridge(deps.value);
  for (const operation of ["catalog.write", "evidence.approve", "rights.grant", "publication.publish", "shell.exec", "mcp.register", "git.push", "deployment.run"]) {
    const result = await bridge.handle(request(operation, {}), { principal });
    assert.equal(result.ok, false, operation);
    assert.equal(result.code, "OPERATION_NOT_ALLOWED", operation);
  }
  assert.equal(deps.calls.length, 0);
});

test("invalid entity types, IDs, and extra input keys are rejected", async () => {
  const deps = services();
  const bridge = createDeerFlowCapabilityBridge(deps.value);
  const bad = [
    request("catalog.read", { entityType: "manufacturer", entityId: "x" }),
    request("catalog.read", { entityType: "robot", entityId: "../secret" }),
    request("source.read", { sourceId: "source-1", url: "https://attacker.invalid" }),
    request("parol6.submit", { jobId: "job-1", sourceId: "source-1", processAuthorized: true }),
  ];
  for (const item of bad) {
    const result = await bridge.handle(item, { principal });
    assert.equal(result.ok, false);
  }
  assert.equal(deps.calls.length, 0);
});

test("PAROL6 retries reuse the durable job while separate principals remain isolated", async () => {
  const data = new Map();
  const storage = {
    async get(key) { return structuredClone(data.get(key)); },
    async transaction(fn) {
      const staged = new Map(data);
      const result = await fn({
        async get(key) { return structuredClone(staged.get(key)); },
        async put(key, value) { staged.set(key, structuredClone(value)); },
      });
      data.clear();
      for (const [key, value] of staged) data.set(key, value);
      return result;
    },
  };
  const registry = new Parol6JobRegistry(storage);
  const deps = services({
    parol6: {
      async submit(args) {
        return registry.create({
          jobId: args.jobId,
          idempotencyKey: args.idempotencyKey,
          workflowId: "parol6-document-v1",
          sourceId: args.sourceId,
          createdAt: 100,
        });
      },
    },
  });
  const bridge = createDeerFlowCapabilityBridge(deps.value);
  const item = request("parol6.submit", { jobId: "job-user-a-1", sourceId: "source-1" }, "retry-key-77");
  const first = await bridge.handle(item, { principal });
  const retry = await bridge.handle(
    request("parol6.submit", { jobId: "job-user-a-2", sourceId: "source-1" }, "retry-key-77"),
    { principal },
  );
  const otherPrincipal = { authenticated: true, userId: "other-user", threadId: "other-thread" };
  const isolated = await bridge.handle(
    request("parol6.submit", { jobId: "job-user-b-1", sourceId: "source-1" }, "retry-key-77"),
    { principal: otherPrincipal },
  );
  assert.equal(first.ok, true);
  assert.equal(retry.ok, true);
  assert.equal(retry.data.duplicate, true);
  assert.equal(retry.data.job.jobId, "job-user-a-1");
  assert.equal(isolated.ok, true);
  assert.equal(isolated.data.duplicate, false);
  assert.equal(isolated.data.job.jobId, "job-user-b-1");
});

test("PAROL6 submission rejects unsafe claims of mutation, approval, rights, or publication", async () => {
  for (const unsafe of [
    { ok: true, catalogMutated: true },
    { ok: true, automaticApproval: true },
    { ok: true, rightsDecisionMade: true },
    { ok: true, publicationPerformed: true },
  ]) {
    const deps = services({ parol6: { async submit() { return unsafe; } } });
    const bridge = createDeerFlowCapabilityBridge(deps.value);
    const result = await bridge.handle(
      request("parol6.submit", { jobId: "job-1", sourceId: "source-1" }),
      { principal },
    );
    assert.equal(result.code, "UNSAFE_WORKFLOW_RESULT");
  }
});

test("service errors are sanitized and do not leak exception text", async () => {
  const deps = services({ sources: { async getSource() { throw new Error("secret path or token"); } } });
  const bridge = createDeerFlowCapabilityBridge(deps.value);
  const result = await bridge.handle(request("source.read", { sourceId: "source-1" }), { principal });
  assert.equal(result.code, "SERVICE_EXECUTION_FAILED");
  assert.equal(JSON.stringify(result).includes("secret path"), false);
});

test("oversized and non-JSON requests are rejected", async () => {
  const deps = services();
  const bridge = createDeerFlowCapabilityBridge(deps.value);
  const oversized = request("source.read", { sourceId: "x", padding: "a".repeat(40_000) });
  assert.equal((await bridge.handle(oversized, { principal })).code, "REQUEST_TOO_LARGE_OR_NOT_JSON");
  assert.equal(deps.calls.length, 0);
});

test("invalid and oversized service results are rejected", async () => {
  const deps = services({ sources: { async getSource() { return { text: "x".repeat(70_000) }; } } });
  const bridge = createDeerFlowCapabilityBridge(deps.value);
  const result = await bridge.handle(request("source.read", { sourceId: "source-1" }), { principal });
  assert.equal(result.code, "INVALID_OR_OVERSIZED_SERVICE_RESULT");
});
