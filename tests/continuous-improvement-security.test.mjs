import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzeContinuousImprovement } from "../agents/continuous-improvement.mjs";

const source = await readFile(new URL("../agents/continuous-improvement.mjs", import.meta.url), "utf8");

test("analyzer source contains no dynamic execution, process access, or network primitives", () => {
  for (const pattern of [
    /\\beval\\s*\\(/,
    /\\bnew\\s+Function\\s*\\(/,
    /\\bFunction\\s*\\(/,
    /\\bfetch\\s*\\(/,
    /\\bXMLHttpRequest\\b/,
    /\\bWebSocket\\b/,
    /\\bprocess\\s*\\./,
    /\\bchild_process\\b/,
    /\\bnode:child_process\\b/,
    /\\bnode:net\\b/,
    /\\bnode:http\\b/,
  ]) assert.equal(pattern.test(source), false, `forbidden capability pattern: ${pattern}`);
});

test("analyzer grants no authority and exposes only advisory recommendations", () => {
  const result = analyzeContinuousImprovement({
    snapshotId: "security:review",
    asOf: "2026-12-19T12:00:00Z",
    metrics: [{ id: "staleEvidenceRate", value: 30 }],
  }, { thresholds: { staleEvidenceRate: { warning: 10, critical: 20 } } });
  assert.equal(result.ok, true);
  for (const key of [
    "externalNetwork", "filesystemWrite", "credentialAccess", "catalogMutation",
    "factualApproval", "rightsDecision", "publication", "merge", "deployment",
    "productionMutation",
  ]) assert.equal(result.policy[key], false, key);
  assert.ok(result.recommendations.every(item =>
    ["critical", "warning", "observe"].includes(item.priority) &&
    typeof item.action === "string" && item.action.length > 0));
  assert.equal(Object.hasOwn(result, "execute"), false);
  assert.equal(Object.hasOwn(result, "commands"), false);
});

test("rejects unexpected fields that could smuggle raw records or execution directives", () => {
  const base = {
    snapshotId: "security:input",
    asOf: "2026-12-19T12:00:00Z",
    metrics: [{ id: "processedCandidates", value: 2 }],
  };
  assert.equal(analyzeContinuousImprovement({ ...base, command: "run" }).code, "INVALID_SNAPSHOT");
  assert.equal(analyzeContinuousImprovement({
    ...base, metrics: [{ id: "processedCandidates", value: 2, rawRecord: { email: "private" } }],
  }).code, "INVALID_METRIC_RECORD");
});
