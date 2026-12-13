/**
 * Build a provenance-aware SVG for an explicitly supplied CNC process workflow.
 * This is a presentation adapter only: it does not infer operations, transitions,
 * machining parameters, toolpaths, or machine capabilities.
 */

const ALLOWED_STATUSES = new Set([
  "illustrative_only",
  "extracted_unverified",
  "source_linked_unverified",
  "source_verified",
  "verified"
]);

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;"
  })[char]);
}

function requireText(value, field) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${field} must be a non-empty string`);
  }
  return value.trim();
}

function validateSteps(steps) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 20) {
    throw new TypeError("steps must contain between 1 and 20 entries");
  }
  const ids = new Set();
  for (const [index, step] of steps.entries()) {
    if (!step || typeof step !== "object" || Array.isArray(step)) {
      throw new TypeError(`steps[${index}] must be an object`);
    }
    const id = requireText(step.id, `steps[${index}].id`);
    if (ids.has(id)) throw new TypeError(`duplicate step id: ${id}`);
    ids.add(id);
    requireText(step.label, `steps[${index}].label`);
    if (step.description !== undefined && typeof step.description !== "string") {
      throw new TypeError(`steps[${index}].description must be a string`);
    }
    if (!ALLOWED_STATUSES.has(step.verificationStatus)) {
      throw new TypeError(`steps[${index}].verificationStatus is not supported`);
    }
    if (step.verificationStatus !== "illustrative_only") {
      requireText(step.sourceId, `steps[${index}].sourceId`);
    } else if (step.sourceId !== undefined && typeof step.sourceId !== "string") {
      throw new TypeError(`steps[${index}].sourceId must be a string when provided`);
    }
  }
  return ids;
}

function validateTransitions(transitions, ids) {
  if (!Array.isArray(transitions) || transitions.length > 40) {
    throw new TypeError("transitions must be an array with at most 40 entries");
  }
  const seen = new Set();
  for (const [index, edge] of transitions.entries()) {
    if (!edge || typeof edge !== "object" || Array.isArray(edge)) {
      throw new TypeError(`transitions[${index}] must be an object`);
    }
    const from = requireText(edge.from, `transitions[${index}].from`);
    const to = requireText(edge.to, `transitions[${index}].to`);
    if (!ids.has(from) || !ids.has(to)) {
      throw new TypeError(`transition references unknown step: ${from} -> ${to}`);
    }
    if (from === to) throw new TypeError("self-referencing transitions are not supported");
    const key = `${from}\u0000${to}`;
    if (seen.has(key)) throw new TypeError(`duplicate transition: ${from} -> ${to}`);
    seen.add(key);
    if (edge.label !== undefined && typeof edge.label !== "string") {
      throw new TypeError(`transitions[${index}].label must be a string`);
    }
  }
}

function wrapText(value, limit = 54) {
  const words = value.split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > limit && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 2);
}

/**
 * @param {{title?: string, language?: "en" | "sr", steps: Array, transitions?: Array}} input
 * @returns {string} Accessible, self-contained SVG markup.
 */
export function buildProcessWorkflowSvg(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("input must be an object");
  }
  const steps = input.steps;
  const ids = validateSteps(steps);
  const transitions = input.transitions ?? [];
  validateTransitions(transitions, ids);
  const title = input.title === undefined ? "CNC process workflow" : requireText(input.title, "title");
  if (input.language !== undefined && !["en", "sr"].includes(input.language)) {
    throw new TypeError("language must be en or sr");
  }
  const isSerbian = input.language === "sr";

  const width = 960;
  const cardWidth = 560;
  const cardHeight = 104;
  const gap = 52;
  const top = 92;
  const cardX = 200;
  const height = top + steps.length * (cardHeight + gap) + 34;
  const indexById = new Map(steps.map((step, index) => [step.id, index]));
  const statusLabels = isSerbian ? {
    illustrative_only: "Samo ilustrativno",
    extracted_unverified: "Izdvojeno · neverifikovano",
    source_linked_unverified: "Povezano sa izvorom · neverifikovano",
    source_verified: "Izvor proveren",
    verified: "Verifikovano"
  } : {
    illustrative_only: "Illustrative only",
    extracted_unverified: "Extracted · unverified",
    source_linked_unverified: "Source-linked · unverified",
    source_verified: "Source verified",
    verified: "Verified"
  };

  const svgDescription = isSerbian
    ? `Dijagram sa ${steps.length} izričito zadatih faza procesa i ${transitions.length} izričito zadatih veza. Redosled procesa ili parametri obrade nisu izvedeni.`
    : `Diagram of ${steps.length} explicitly supplied process steps and ${transitions.length} explicitly supplied transitions. No process sequence or machining parameters are inferred.`;
  const svgSubtitle = isSerbian
    ? "Izričito zadat tok · poreklo sačuvano · nije uputstvo za obradu"
    : "Explicitly supplied workflow · provenance retained · not machining instructions";

  const cards = steps.map((step, index) => {
    const y = top + index * (cardHeight + gap);
    const labelLines = wrapText(step.label, 48);
    const descriptionLines = step.description ? wrapText(step.description, 72) : [];
    const status = statusLabels[step.verificationStatus];
    const source = step.sourceId ? `${isSerbian ? "Izvor" : "Source"}: ${step.sourceId}` : (isSerbian ? "Bez izvora · ilustrativno" : "No source · illustrative");
    return `
      <g id="step-${index}" role="group" aria-label="${escapeXml(step.label)}">
        <rect x="${cardX}" y="${y}" width="${cardWidth}" height="${cardHeight}" rx="14" fill="#10243b" stroke="#54718f" stroke-width="2"/>
        <circle cx="${cardX + 28}" cy="${y + 28}" r="15" fill="#1e4568" stroke="#8fb8dc"/>
        <text x="${cardX + 28}" y="${y + 33}" text-anchor="middle" font-size="14" font-weight="700" fill="#ffffff">${index + 1}</text>
        <text x="${cardX + 56}" y="${y + 31}" font-size="19" font-weight="700" fill="#f4f8fc">${escapeXml(labelLines[0] ?? "")}</text>
        ${labelLines[1] ? `<text x="${cardX + 56}" y="${y + 53}" font-size="17" font-weight="700" fill="#f4f8fc">${escapeXml(labelLines[1])}</text>` : ""}
        ${descriptionLines.length ? `<text x="${cardX + 56}" y="${y + 73}" font-size="12" fill="#c2d1df">${escapeXml(descriptionLines.join(" "))}</text>` : ""}
        <text x="${cardX + 56}" y="${y + 92}" font-size="11" fill="#a9c4dc">${escapeXml(status)} · ${escapeXml(source)}</text>
      </g>`;
  }).join("");

  const edges = transitions.map((edge, index) => {
    const fromIndex = indexById.get(edge.from);
    const toIndex = indexById.get(edge.to);
    const fromY = top + fromIndex * (cardHeight + gap) + cardHeight;
    const toY = top + toIndex * (cardHeight + gap);
    const startX = cardX + cardWidth / 2;
    const endX = startX;
    const midY = (fromY + toY) / 2;
    const path = toIndex > fromIndex
      ? `M ${startX} ${fromY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${toY - 8}`
      : `M ${cardX + cardWidth} ${fromY - 8} C 850 ${fromY}, 850 ${toY}, ${cardX + cardWidth} ${toY + 8}`;
    const label = edge.label ? `<text x="790" y="${midY}" font-size="11" fill="#b7c9da">${escapeXml(edge.label)}</text>` : "";
    return `<g id="transition-${index}"><path d="${path}" fill="none" stroke="#8fb8dc" stroke-width="2" marker-end="url(#arrow)"/>${label}</g>`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="workflow-title workflow-desc">
  <title id="workflow-title">${escapeXml(title)}</title>
  <desc id="workflow-desc">${escapeXml(svgDescription)}</desc>
  <defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L0,6 L9,3 z" fill="#8fb8dc"/></marker></defs>
  <rect width="100%" height="100%" fill="#081522"/>
  <text x="48" y="52" font-size="24" font-weight="700" fill="#f4f8fc">${escapeXml(title)}</text>
  <text x="48" y="74" font-size="12" fill="#a9c4dc">${escapeXml(svgSubtitle)}</text>
  ${edges}
  ${cards}
</svg>`;
}
