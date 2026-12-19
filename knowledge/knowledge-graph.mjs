/**
 * Roboscopia typed Knowledge Graph.
 * Deterministic, read-only graph validation and traversal; no discovery or approval authority.
 */
const ID = /^[a-z0-9][a-z0-9._:-]{1,127}$/;
const SHA256 = /^[a-f0-9]{64}$/i;
const NODE_TYPES = new Set(["manufacturer", "model", "component", "configuration", "source", "evidence", "claim", "process"]);
const CLAIM_STATES = new Set(["unknown", "unverified", "verified", "conflicted", "not_applicable"]);
const RIGHTS_STATES = new Set(["unknown", "allowed", "denied"]);
const EDGE_STATES = new Set(["unknown", "unverified", "verified", "conflicted"]);
const EDGE_TYPES = {
  manufactured_by: [["model"], ["manufacturer"]],
  has_component: [["model", "configuration"], ["component"]],
  component_of: [["component"], ["model", "configuration"]],
  configured_as: [["model"], ["configuration"]],
  has_claim: [["model", "component", "configuration", "process"], ["claim"]],
  supported_by: [["claim"], ["source"]],
  evidenced_by: [["claim"], ["evidence"]],
  derived_from: [["evidence"], ["evidence", "source"]],
  applies_to: [["source", "evidence", "claim"], ["model", "component", "configuration"]],
  performs: [["model", "component"], ["process"]],
  related_to: [null, null],
};
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const uniqueIds = value => Array.isArray(value) && value.length <= 500 &&
  value.every(item => typeof item === "string" && ID.test(item)) && new Set(value).size === value.length;
const refList = (value, field, errors) => {
  if (!uniqueIds(value ?? [])) errors.push("INVALID_" + field.toUpperCase());
};
const validRights = (rights, errors) => {
  if (!plain(rights)) { errors.push("RIGHTS_OBJECT_REQUIRED"); return; }
  for (const scope of ["process", "download", "publicDisplay"]) {
    if (!RIGHTS_STATES.has(rights[scope])) errors.push("INVALID_RIGHTS_" + scope.toUpperCase());
  }
  refList(rights.evidenceRefs ?? [], "rightsEvidenceRefs", errors);
  if (rights.publicDisplay === "allowed" && !(rights.evidenceRefs?.length)) {
    errors.push("PUBLIC_DISPLAY_REQUIRES_RIGHTS_EVIDENCE_REFS");
  }
};
function validateNode(node) {
  const errors = [];
  if (!plain(node)) return ["NODE_MUST_BE_OBJECT"];
  if (typeof node.id !== "string" || !ID.test(node.id)) errors.push("INVALID_NODE_ID");
  if (!NODE_TYPES.has(node.type)) errors.push("INVALID_NODE_TYPE");
  if (typeof node.label !== "string" || !node.label.trim() || node.label.length > 240) errors.push("INVALID_NODE_LABEL");
  refList(node.sourceRefs ?? [], "sourceRefs", errors);
  refList(node.evidenceRefs ?? [], "evidenceRefs", errors);
  if (node.claimStatus !== undefined && !CLAIM_STATES.has(node.claimStatus)) errors.push("INVALID_CLAIM_STATUS");
  if (node.type === "claim") {
    if (!CLAIM_STATES.has(node.claimStatus)) errors.push("CLAIM_STATUS_REQUIRED");
    if (node.claimStatus === "verified" && (!(node.sourceRefs?.length) || !(node.evidenceRefs?.length))) {
      errors.push("VERIFIED_CLAIM_REQUIRES_SOURCE_AND_EVIDENCE_REFS");
    }
  }
  if (node.rights !== undefined) validRights(node.rights, errors);
  if (node.type === "evidence") {
    if (!Array.isArray(node.sourceRefs) || node.sourceRefs.length === 0) errors.push("EVIDENCE_REQUIRES_SOURCE_REF");
    if (typeof node.documentSha256 !== "string" || !SHA256.test(node.documentSha256)) errors.push("EVIDENCE_REQUIRES_DOCUMENT_SHA256");
    if (typeof node.locator !== "string" || !node.locator.trim() || node.locator.length > 1000) errors.push("EVIDENCE_REQUIRES_LOCATOR");
  }
  return errors;
}
function validateEdge(edge) {
  const errors = [];
  if (!plain(edge)) return ["EDGE_MUST_BE_OBJECT"];
  if (typeof edge.id !== "string" || !ID.test(edge.id)) errors.push("INVALID_EDGE_ID");
  const definition = EDGE_TYPES[edge.type];
  if (!definition) errors.push("INVALID_EDGE_TYPE");
  if (typeof edge.from !== "string" || !ID.test(edge.from) || typeof edge.to !== "string" || !ID.test(edge.to)) {
    errors.push("INVALID_EDGE_ENDPOINT");
  }
  if (!EDGE_STATES.has(edge.status)) errors.push("INVALID_EDGE_STATUS");
  refList(edge.sourceRefs ?? [], "edgeSourceRefs", errors);
  refList(edge.evidenceRefs ?? [], "edgeEvidenceRefs", errors);
  if (definition && definition[0] && definition[1] && edge.fromNodeType && edge.toNodeType) {
    if (!definition[0].includes(edge.fromNodeType) || !definition[1].includes(edge.toNodeType)) errors.push("EDGE_TYPE_ENDPOINT_MISMATCH");
  }
  if (edge.status === "verified" && !(edge.evidenceRefs?.length)) errors.push("VERIFIED_EDGE_REQUIRES_EVIDENCE_REFS");
  if (!(edge.sourceRefs?.length)) errors.push("EDGE_REQUIRES_SOURCE_REFS");
  return errors;
}

/**
 * Build a deterministic typed graph from explicitly supplied records.
 * References must resolve to nodes of the declared type; no records are inferred.
 */
export function buildKnowledgeGraph({ nodes, edges }, { maxNodes = 10000, maxEdges = 50000 } = {}) {
  if (!Array.isArray(nodes) || !Array.isArray(edges) || nodes.length > maxNodes || edges.length > maxEdges ||
      !Number.isInteger(maxNodes) || maxNodes < 1 || !Number.isInteger(maxEdges) || maxEdges < 0) {
    return { ok: false, code: "INVALID_GRAPH_INPUT", nodes: [], edges: [], errors: [] };
  }
  const errors = [];
  const nodeById = new Map();
  for (const node of nodes) {
    const issues = validateNode(node);
    if (issues.length) errors.push({ id: node?.id ?? null, errors: issues });
    else if (nodeById.has(node.id)) errors.push({ id: node.id, errors: ["DUPLICATE_NODE_ID"] });
    else nodeById.set(node.id, node);
  }
  const edgeById = new Map();
  for (const edge of edges) {
    const issues = validateEdge(edge);
    if (issues.length) errors.push({ id: edge?.id ?? null, errors: issues });
    else if (edgeById.has(edge.id)) errors.push({ id: edge.id, errors: ["DUPLICATE_EDGE_ID"] });
    else edgeById.set(edge.id, edge);
  }
  if (errors.length) return { ok: false, code: "INVALID_GRAPH_RECORDS", nodes: [], edges: [], errors };

  const resolveRefs = (ownerId, refs, expectedType, field) => {
    for (const ref of refs ?? []) {
      const target = nodeById.get(ref);
      if (!target) errors.push({ id: ownerId, errors: ["UNRESOLVED_" + field.toUpperCase() + ":" + ref] });
      else if (target.type !== expectedType) errors.push({ id: ownerId, errors: ["INVALID_" + field.toUpperCase() + "_TYPE:" + ref] });
    }
  };
  for (const node of nodeById.values()) {
    resolveRefs(node.id, node.sourceRefs, "source", "source_ref");
    resolveRefs(node.id, node.evidenceRefs, "evidence", "evidence_ref");
    if (node.rights) resolveRefs(node.id, node.rights.evidenceRefs, "evidence", "rights_evidence_ref");
  }
  for (const edge of edgeById.values()) {
    const from = nodeById.get(edge.from);
    const to = nodeById.get(edge.to);
    if (!from || !to) errors.push({ id: edge.id, errors: ["UNRESOLVED_EDGE_ENDPOINT"] });
    else {
      const [fromTypes, toTypes] = EDGE_TYPES[edge.type];
      if (fromTypes && (!fromTypes.includes(from.type) || !toTypes.includes(to.type))) {
        errors.push({ id: edge.id, errors: ["EDGE_TYPE_ENDPOINT_MISMATCH"] });
      }
    }
    resolveRefs(edge.id, edge.sourceRefs, "source", "source_ref");
    resolveRefs(edge.id, edge.evidenceRefs, "evidence", "evidence_ref");
  }
  if (errors.length) return { ok: false, code: "UNRESOLVED_GRAPH_REFERENCES", nodes: [], edges: [], errors };

  const adjacency = new Map([...nodeById.keys()].map(id => [id, []]));
  for (const edge of edgeById.values()) {
    adjacency.get(edge.from).push({ edgeId: edge.id, nodeId: edge.to, direction: "out" });
    adjacency.get(edge.to).push({ edgeId: edge.id, nodeId: edge.from, direction: "in" });
  }
  for (const list of adjacency.values()) list.sort((a, b) => a.nodeId.localeCompare(b.nodeId) || a.edgeId.localeCompare(b.edgeId));
  const sortedNodes = [...nodeById.values()].sort((a, b) => a.id.localeCompare(b.id)).map(node => ({
    ...node, sourceRefs: [...(node.sourceRefs ?? [])], evidenceRefs: [...(node.evidenceRefs ?? [])],
  }));
  const sortedEdges = [...edgeById.values()].sort((a, b) => a.id.localeCompare(b.id)).map(edge => ({ ...edge }));
  const degree = [...adjacency.values()].reduce((sum, list) => sum + list.length, 0);
  return {
    ok: true, code: "KNOWLEDGE_GRAPH_READY", nodes: sortedNodes, edges: sortedEdges,
    adjacency: Object.fromEntries([...adjacency.entries()]),
    summary: {
      nodeCount: sortedNodes.length, edgeCount: sortedEdges.length,
      isolatedNodeCount: [...adjacency.values()].filter(list => list.length === 0).length,
      directedDegreeTotal: degree,
      nodeTypes: Object.fromEntries([...NODE_TYPES].sort().map(type => [type, sortedNodes.filter(node => node.type === type).length])),
      edgeTypes: Object.fromEntries([...new Set(sortedEdges.map(edge => edge.type))].sort().map(type => [type, sortedEdges.filter(edge => edge.type === type).length])),
    },
    policy: { deterministic: true, readsOnly: true, factsVerified: false, rightsDecided: false, catalogMutation: false, publication: false },
  };
}

/** Deterministic bounded breadth-first path lookup; traverses declared edges only. */
export function findKnowledgePath(graph, from, to, { maxDepth = 8, maxVisited = 10000 } = {}) {
  if (!graph?.ok || !graph.adjacency || !graph.nodes || !graph.edges ||
      typeof from !== "string" || typeof to !== "string" ||
      !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 32 ||
      !Number.isInteger(maxVisited) || maxVisited < 1 || maxVisited > 10000) {
    return { ok: false, code: "INVALID_PATH_INPUT", path: [] };
  }
  const nodeIds = new Set(graph.nodes.map(node => node.id));
  if (!nodeIds.has(from) || !nodeIds.has(to)) return { ok: false, code: "UNKNOWN_NODE", path: [] };
  if (from === to) return { ok: true, code: "PATH_FOUND", path: [from], edgeIds: [], visited: 1 };
  const edgeById = new Map(graph.edges.map(edge => [edge.id, edge]));
  const queue = [{ id: from, path: [from], edgeIds: [] }];
  const visited = new Set([from]);
  while (queue.length && visited.size <= maxVisited) {
    const current = queue.shift();
    if (current.path.length - 1 >= maxDepth) continue;
    for (const next of graph.adjacency[current.id] ?? []) {
      if (visited.has(next.nodeId)) continue;
      const path = [...current.path, next.nodeId];
      const edgeIds = [...current.edgeIds, next.edgeId];
      if (next.nodeId === to) return { ok: true, code: "PATH_FOUND", path, edgeIds, visited: visited.size + 1 };
      visited.add(next.nodeId);
      queue.push({ id: next.nodeId, path, edgeIds });
      if (visited.size >= maxVisited) break;
    }
  }
  return { ok: true, code: "NO_PATH", path: [], edgeIds: [], visited: visited.size };
}
