const SVG_NS = "http://www.w3.org/2000/svg";
const MAX_NODES = 40;
const MAX_EDGES = 80;

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[char]);
}

function finitePositive(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Build a deterministic, dependency-free SVG system diagram.
 * Input is a trusted structured graph; labels are always XML-escaped.
 * This renderer does not infer technical relationships or missing values.
 */
export function buildTechnicalDiagramSvg(graph, options = {}) {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    throw new TypeError("Diagram requires nodes and edges arrays.");
  }
  if (graph.nodes.length === 0 || graph.nodes.length > MAX_NODES) {
    throw new RangeError(`Diagram must contain 1-${MAX_NODES} nodes.`);
  }
  if (graph.edges.length > MAX_EDGES) {
    throw new RangeError(`Diagram cannot contain more than ${MAX_EDGES} edges.`);
  }

  const ids = new Set();
  for (const node of graph.nodes) {
    if (!node || typeof node.id !== "string" || !node.id.trim() || ids.has(node.id)) {
      throw new TypeError("Every diagram node needs a unique non-empty string id.");
    }
    if (typeof node.label !== "string" || !node.label.trim()) {
      throw new TypeError("Every diagram node needs a non-empty label.");
    }
    ids.add(node.id);
  }
  for (const edge of graph.edges) {
    if (!edge || !ids.has(edge.from) || !ids.has(edge.to)) {
      throw new TypeError("Every diagram edge must reference existing node ids.");
    }
  }

  const width = finitePositive(options.width, 960);
  const nodeWidth = finitePositive(options.nodeWidth, 220);
  const nodeHeight = finitePositive(options.nodeHeight, 72);
  const gapX = finitePositive(options.gapX, 72);
  const gapY = finitePositive(options.gapY, 48);
  const columns = Math.max(1, Math.min(graph.nodes.length, Math.floor(finitePositive(options.columns, 3))));
  const rows = Math.ceil(graph.nodes.length / columns);
  const height = Math.max(180, 56 + rows * nodeHeight + (rows - 1) * gapY);
  const contentWidth = columns * nodeWidth + (columns - 1) * gapX;
  const left = Math.max(20, (width - contentWidth) / 2);
  const positions = new Map();

  graph.nodes.forEach((node, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    positions.set(node.id, {
      x: left + column * (nodeWidth + gapX),
      y: 28 + row * (nodeHeight + gapY),
      cx: left + column * (nodeWidth + gapX) + nodeWidth / 2,
      cy: 28 + row * (nodeHeight + gapY) + nodeHeight / 2
    });
  });

  const edgeMarkup = graph.edges.map((edge) => {
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    const label = edge.label ? `<text class="edge-label" x="${(from.cx + to.cx) / 2}" y="${(from.cy + to.cy) / 2 - 8}" text-anchor="middle">${escapeXml(edge.label)}</text>` : "";
    return `<path class="edge" d="M ${from.cx} ${from.cy + nodeHeight / 2} L ${to.cx} ${to.cy - nodeHeight / 2}" marker-end="url(#arrow)"/>${label}`;
  }).join("");

  const nodeMarkup = graph.nodes.map((node) => {
    const point = positions.get(node.id);
    const state = typeof node.status === "string" ? node.status : "unspecified";
    return `<g class="node" role="group" aria-label="${escapeXml(node.label)}">
      <rect x="${point.x}" y="${point.y}" width="${nodeWidth}" height="${nodeHeight}" rx="10"/>
      <text class="node-label" x="${point.cx}" y="${point.cy - 3}" text-anchor="middle">${escapeXml(node.label)}</text>
      <text class="node-status" x="${point.cx}" y="${point.cy + 18}" text-anchor="middle">${escapeXml(state)}</text>
    </g>`;
  }).join("");

  const title = escapeXml(typeof graph.title === "string" ? graph.title : "Technical system diagram");
  const description = escapeXml(typeof graph.description === "string" ? graph.description : "Diagram generated from structured, source-controlled relationships.");
  return `<svg xmlns="${SVG_NS}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="diagram-title diagram-description">
    <title id="diagram-title">${title}</title>
    <desc id="diagram-description">${description}</desc>
    <defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L0,6 L7,3 z" fill="#72c9e8"/></marker></defs>
    <style>
      .edge{fill:none;stroke:#72c9e8;stroke-width:2;opacity:.8}
      .edge-label{fill:#a9c8dd;font:12px system-ui,sans-serif}
      .node rect{fill:#102a40;stroke:#4a7897;stroke-width:1.4}
      .node-label{fill:#eff7ff;font:600 14px system-ui,sans-serif}
      .node-status{fill:#9bb5c9;font:11px system-ui,sans-serif}
    </style>
    ${edgeMarkup}
    ${nodeMarkup}
  </svg>`;
}

export function createTechnicalDiagramElement(documentRef, graph, options = {}) {
  if (!documentRef || typeof documentRef.createElement !== "function") {
    throw new TypeError("A document implementation is required.");
  }
  const wrapper = documentRef.createElement("div");
  wrapper.className = "technical-diagram";
  wrapper.setAttribute("role", "img");
  wrapper.setAttribute("aria-label", typeof graph?.title === "string" ? graph.title : "Technical system diagram");
  wrapper.innerHTML = buildTechnicalDiagramSvg(graph, options);
  return wrapper;
}
