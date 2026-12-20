import test from "node:test";
import assert from "node:assert/strict";
import { createRoboscopiaDiscoveryExecutor } from "../adapters/roboscopia-worker-discovery-executor.mjs";

const jobId = "123e4567-e89b-42d3-a456-426614174012";
const url = "https://docs.example.com/specs";
const evidenceRegistry = { sources: [{
  id: "doc-example-01", canonicalSourceId: "src-1234",
  sourcePageUrl: url, officialHost: "docs.example.com",
}] };
const grant = {
  documentRegistryId: "doc-example-01", sourceId: "src-1234",
  sourcePageUrl: url, officialHost: "docs.example.com",
  authorityTier: "manufacturer_primary", reviewStatus: "verified",
  automatedAccessPermitted: true,
  rights: { reviewedBy: "test-reviewer", reviewedAt: "2026-12-20", basis: "synthetic test grant" },
};
const enabledAccess = { policy: { networkAutomation: true, scraping: true }, grants: [grant] };
const request = {
  schemaVersion: 1, kind: "discover", jobId,
  documentRegistryId: "doc-example-01", sourceId: "src-1234",
  sourcePageUrl: url, maxPages: 5, maxDepth: 1, queuedAt: 1,
};

function response(body, type = "text/plain") {
  return new Response(body, { status: 200, headers: { "content-type": type } });
}

test("authorized queue request performs bounded discovery and persists evidence candidate metadata", async () => {
  const calls = [];
  const saved = [];
  const fetchImpl = async raw => {
    const parsed = new URL(raw); calls.push(parsed.pathname);
    if (parsed.pathname === "/robots.txt") return response("User-agent: *\nAllow: /", "text/plain");
    if (parsed.pathname === "/specs") return response('<html><title>Official specification</title><a href="/details">Details</a><a href="/manual.pdf">PDF manual</a></html>', "text/html");
    if (parsed.pathname === "/details") return response("<html><title>Details page</title></html>", "text/html");
    throw new Error("unexpected path");
  };
  const execute = createRoboscopiaDiscoveryExecutor({
    evidenceRegistry, accessRegistry: enabledAccess, fetchImpl,
    persistResult: async result => saved.push(structuredClone(result)),
    now: () => "2026-12-20T12:00:00.000Z",
  });
  const result = await execute(request);
  assert.equal(result.ok, true);
  assert.equal(result.status, "completed");
  assert.equal(result.result.counts.pagesFetched, 2);
  assert.equal(result.result.pages[0].captureSha256.length, 64);
  assert.equal(result.result.pages[0].title, "Official specification");
  assert.equal(result.result.evidenceCandidates.length, 3);
  assert.equal(result.result.evidenceCandidates[0].status, "candidate_for_review");
  assert.equal(result.result.evidenceCandidates[0].captureSha256.length, 64);
  assert.equal(result.result.evidenceCandidates[0].publicDisplayStatus, "not_authorized");
  assert.equal(result.result.evidenceCandidates[2].kind, "document_reference");
  assert.equal(result.result.evidenceCandidates[2].downloadEligible, false);
  assert.match(result.result.evidenceCandidates[0].candidateId, /^evc-[a-f0-9]{32}$/);
  assert.deepEqual(calls, ["/robots.txt", "/specs", "/details"]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].policy.evidenceApproved, false);
  assert.equal(saved[0].policy.catalogMutation, false);
  assert.equal(saved[0].policy.publication, false);
});

test("empty default-deny registry persists a held result without making a network request", async () => {
  let networkCalls = 0;
  const saved = [];
  const execute = createRoboscopiaDiscoveryExecutor({
    evidenceRegistry, accessRegistry: { policy: { networkAutomation: false, scraping: false }, grants: [] },
    fetchImpl: async () => { networkCalls++; throw new Error("network must not run"); },
    persistResult: async result => saved.push(result),
    now: () => "2026-12-20T12:00:00.000Z",
  });
  const result = await execute(request);
  assert.equal(result.status, "held");
  assert.equal(result.reasonCode, "GLOBAL_AUTOMATED_ACCESS_POLICY_DISABLED");
  assert.equal(networkCalls, 0);
  assert.equal(saved[0].policy.networkRequestMade, false);
});

test("queue identity mismatch is held before network access", async () => {
  let networkCalls = 0;
  const saved = [];
  const execute = createRoboscopiaDiscoveryExecutor({
    evidenceRegistry, accessRegistry: enabledAccess,
    fetchImpl: async () => { networkCalls++; throw new Error("network must not run"); },
    persistResult: async result => saved.push(result),
  });
  const result = await execute({ ...request, sourceId: "src-9999" });
  assert.equal(result.status, "held");
  assert.equal(result.reasonCode, "QUEUE_SOURCE_BINDING_MISMATCH");
  assert.equal(networkCalls, 0);
});

test("malformed discovery queue message is rejected without persistence", async () => {
  let persisted = false;
  const execute = createRoboscopiaDiscoveryExecutor({
    evidenceRegistry, accessRegistry: enabledAccess,
    persistResult: async () => { persisted = true; },
  });
  const result = await execute({ ...request, maxPages: 500 });
  assert.equal(result.code, "DISCOVERY_QUEUE_MESSAGE_INVALID");
  assert.equal(result.terminal, true);
  assert.equal(persisted, false);
});

test("discovery queue handler retries active-lease duplicates without re-execution", async () => {
  const { createRoboscopiaDiscoveryQueueHandler } = await import("../adapters/roboscopia-worker-discovery-executor.mjs");
  let claims = 0;
  let executions = 0;
  const messages = [0, 1].map(() => ({
    body: request, attempts: 1, acked: false, retried: false, retryOptions: null,
    ack() { this.acked = true; }, retry(options) { this.retried = true; this.retryOptions = options; },
  }));
  const handler = createRoboscopiaDiscoveryQueueHandler({
    claimJob: async () => ++claims === 1
      ? { ok: true, claimed: true, claimVersion: 1 }
      : { ok: true, claimed: false, terminal: false, retryAfterSeconds: 45 },
    execute: async (_body, claim) => { executions++; assert.equal(claim.claimVersion, 1); return { ok: true, status: "completed" }; },
  });
  await handler({ messages });
  assert.equal(claims, 2);
  assert.equal(executions, 1);
  assert.equal(messages[0].acked, true);
  assert.equal(messages[1].retried, true);
  assert.deepEqual(messages[1].retryOptions, { delaySeconds: 45 });
});
test("robots availability failures remain fail-closed and request a queue retry", async () => {
  let networkCalls = 0;
  let persisted = false;
  const execute = createRoboscopiaDiscoveryExecutor({
    evidenceRegistry, accessRegistry: enabledAccess,
    fetchImpl: async () => { networkCalls++; return new Response("unavailable", { status: 503 }); },
    persistResult: async () => { persisted = true; },
  });
  const result = await execute(request, { claimVersion: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.retryable, true);
  assert.equal(result.code, "ROBOTS_UNAVAILABLE_FAIL_CLOSED");
  assert.equal(networkCalls, 1);
  assert.equal(persisted, false);
});
