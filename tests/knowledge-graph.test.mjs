import test from "node:test";
import assert from "node:assert/strict";
import { buildKnowledgeGraph, findKnowledgePath } from "../knowledge/knowledge-graph.mjs";

const source = { id: "source:maker", type: "source", label: "Official manufacturer page" };
const evidence = {
  id: "evidence:spot-spec", type: "evidence", label: "Spot specification locator",
  sourceRefs: ["source:maker"], documentSha256: "a".repeat(64), locator: "PDF p. 12, Maximum payload",
};
const nodes = [
  { id: "manufacturer:bd", type: "manufacturer", label: "Boston Dynamics", sourceRefs: ["source:maker"] },
  { id: "model:spot", type: "model", label: "Spot", sourceRefs: ["source:maker"] },
  { id: "component:arm", type: "component", label: "Arm payload", sourceRefs: ["source:maker"] },
  { id: "claim:payload", type: "claim", label: "Payload claim", claimStatus: "unverified", sourceRefs: ["source:maker"], evidenceRefs: ["evidence:spot-spec"] },
  source, evidence,
];
const edges = [
  { id: "edge:spot-maker", type: "manufactured_by", from: "model:spot", to: "manufacturer:bd", status: "unverified", sourceRefs: ["source:maker"] },
  { id: "edge:spot-arm", type: "has_component", from: "model:spot", to: "component:arm", status: "unverified", sourceRefs: ["source:maker"] },
  { id: "edge:spot-claim", type: "has_claim", from: "model:spot", to: "claim:payload", status: "unverified", sourceRefs: ["source:maker"] },
  { id: "edge:claim-evidence", type: "evidenced_by", from: "claim:payload", to: "evidence:spot-spec", status: "unverified", sourceRefs: ["source:maker"], evidenceRefs: ["evidence:spot-spec"] },
];

test("builds deterministic typed graph with provenance and summary", () => {
  const graph = buildKnowledgeGraph({ nodes, edges });
  assert.equal(graph.ok, true);
  assert.deepEqual(graph.nodes.map(node => node.id), [...graph.nodes.map(node => node.id)].sort());
  assert.equal(graph.summary.nodeCount, 6);
  assert.equal(graph.summary.edgeCount, 4);
  assert.equal(graph.policy.factsVerified, false);
  assert.equal(graph.policy.publication, false);
  assert.equal(graph.nodes.find(node => node.id === "claim:payload").claimStatus, "unverified");
});

test("finds a deterministic path across declared relationships", () => {
  const graph = buildKnowledgeGraph({ nodes, edges });
  const result = findKnowledgePath(graph, "model:spot", "evidence:spot-spec");
  assert.equal(result.ok, true);
  assert.equal(result.code, "PATH_FOUND");
  assert.deepEqual(result.path, ["model:spot", "claim:payload", "evidence:spot-spec"]);
  assert.deepEqual(result.edgeIds, ["edge:spot-claim", "edge:claim-evidence"]);
});

test("rejects duplicate IDs, malformed evidence and invalid relationship endpoints", () => {
  assert.equal(buildKnowledgeGraph({ nodes: [...nodes, nodes[0]], edges }).ok, false);
  const badEvidence = nodes.map(node => node.id === "evidence:spot-spec" ? { ...node, documentSha256: "bad" } : node);
  assert.ok(buildKnowledgeGraph({ nodes: badEvidence, edges }).errors.some(item => item.errors.includes("EVIDENCE_REQUIRES_DOCUMENT_SHA256")));
  const badEdges = edges.map(edge => edge.id === "edge:spot-maker" ? { ...edge, to: "component:arm" } : edge);
  assert.ok(buildKnowledgeGraph({ nodes, edges: badEdges }).errors.some(item => item.errors.includes("EDGE_TYPE_ENDPOINT_MISMATCH")));
});

test("fails closed for dangling references and missing edge provenance", () => {
  const dangling = nodes.map(node => node.id === "model:spot" ? { ...node, sourceRefs: ["source:missing"] } : node);
  assert.ok(buildKnowledgeGraph({ nodes: dangling, edges }).errors.some(item => item.errors.some(code => code.startsWith("UNRESOLVED_SOURCE_REF"))));
  const noSource = edges.map(edge => edge.id === "edge:spot-arm" ? { ...edge, sourceRefs: [] } : edge);
  assert.ok(buildKnowledgeGraph({ nodes, edges: noSource }).errors.some(item => item.errors.includes("EDGE_REQUIRES_SOURCE_REFS")));
});

test("verified claims and public-display rights require explicit evidence", () => {
  const badClaim = nodes.map(node => node.id === "claim:payload" ? { ...node, claimStatus: "verified", evidenceRefs: [] } : node);
  assert.ok(buildKnowledgeGraph({ nodes: badClaim, edges }).errors.some(item => item.errors.includes("VERIFIED_CLAIM_REQUIRES_SOURCE_AND_EVIDENCE_REFS")));
  const badRights = nodes.map(node => node.id === "model:spot" ? { ...node, rights: { process: "allowed", download: "unknown", publicDisplay: "allowed", evidenceRefs: [] } } : node);
  assert.ok(buildKnowledgeGraph({ nodes: badRights, edges }).errors.some(item => item.errors.includes("PUBLIC_DISPLAY_REQUIRES_RIGHTS_EVIDENCE_REFS")));
});

test("path traversal is bounded and reports unknown nodes safely", () => {
  const graph = buildKnowledgeGraph({ nodes, edges });
  assert.equal(findKnowledgePath(graph, "model:spot", "source:missing").code, "UNKNOWN_NODE");
  assert.equal(findKnowledgePath(graph, "model:spot", "evidence:spot-spec", { maxDepth: 1 }).code, "NO_PATH");
  assert.equal(findKnowledgePath(graph, "model:spot", "evidence:spot-spec", { maxVisited: 0 }).code, "INVALID_PATH_INPUT");
});

test("does not mutate input records", () => {
  const inputNodes = structuredClone(nodes);
  const inputEdges = structuredClone(edges);
  buildKnowledgeGraph({ nodes: inputNodes, edges: inputEdges });
  assert.deepEqual(inputNodes, nodes);
  assert.deepEqual(inputEdges, edges);
});
