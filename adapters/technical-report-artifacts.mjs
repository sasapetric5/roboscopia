import { createHash } from "node:crypto";

const MAX_CLAIMS = 100;
const MAX_FIELD_LENGTH = 1000;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonBlank = value => typeof value === "string" && value.trim().length > 0;
const scalar = value => (typeof value === "string" && value.trim().length > 0) || (typeof value === "number" && Number.isFinite(value));

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (isRecord(value)) return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}
function xml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
  })[char]);
}
function limit(value, field) {
  const text = String(value ?? "");
  if (text.length > MAX_FIELD_LENGTH) throw new TypeError("REPORT_FIELD_TOO_LONG:" + field);
  return text;
}
function prepare(data, generatedAt) {
  if (!isRecord(data) || !nonBlank(data.configurationId)) throw new TypeError("REPORT_CONFIGURATION_REQUIRED");
  if (!nonBlank(generatedAt) || !Number.isFinite(Date.parse(generatedAt))) throw new TypeError("REPORT_TIMESTAMP_INVALID");
  const rights = data.publicationRights ?? data.contentRights ?? {};
  const decisionRef = rights.decisionRef ?? data.publicationRightsDecisionRef;
  if (rights.permissions?.PUBLIC_DISPLAY !== true || !nonBlank(decisionRef)) {
    throw new Error("PUBLIC_DISPLAY_RIGHTS_REQUIRED");
  }
  if (!Array.isArray(data.specifications) || data.specifications.length === 0 || data.specifications.length > MAX_CLAIMS) {
    throw new TypeError("REPORT_CLAIMS_MUST_BE_1_TO_100");
  }
  const claims = data.specifications.map((spec, index) => {
    if (!isRecord(spec) || !nonBlank(spec.name) || !scalar(spec.value)) {
      throw new TypeError("REPORT_CLAIM_NAME_AND_SCALAR_VALUE_REQUIRED:" + index);
    }
    const sourceId = spec.sourceId ?? spec.provenance?.sourceId;
    const verificationStatus = spec.provenance?.verificationStatus ?? spec.verificationStatus;
    if (!nonBlank(sourceId) || !nonBlank(verificationStatus)) {
      throw new TypeError("REPORT_CLAIM_PROVENANCE_REQUIRED:" + index);
    }
    const unit = typeof spec.unit === "string" && spec.unit.trim() ? spec.unit.trim() : "unit_not_specified";
    return {
      name: limit(spec.name, "claim.name"),
      value: limit(spec.value, "claim.value"),
      unit: limit(unit, "claim.unit"),
      sourceId: limit(sourceId, "claim.sourceId"),
      verificationStatus: limit(verificationStatus, "claim.verificationStatus"),
      locator: limit(spec.locator ?? spec.provenance?.locator ?? "locator_not_registered", "claim.locator"),
    };
  });
  const sources = [...new Set([
    ...(Array.isArray(data.sourceReferences) ? data.sourceReferences.filter(nonBlank) : []),
    ...claims.map(claim => claim.sourceId),
  ])].sort();
  const model = data.model ?? data.title ?? data.name ?? "Technical report";
  if (!nonBlank(model)) throw new TypeError("REPORT_MODEL_NAME_REQUIRED");
  const snapshot = {
    objectId: data.id ?? null,
    model,
    configurationId: data.configurationId,
    claims,
    sources,
    rightsDecisionRef: decisionRef,
  };
  const dataSnapshotHash = sha256(canonical(snapshot));
  return {
    ...snapshot,
    model: limit(snapshot.model, "model"),
    generatedAt,
    rightsDecisionRef: limit(decisionRef, "rightsDecisionRef"),
    dataSnapshotHash,
  };
}

function manifestFor(prepared, artifactType, contentType, bytes) {
  const manifest = {
    schemaVersion: "1.0.0",
    artifactType,
    generatedAt: prepared.generatedAt,
    contentType,
    byteLength: bytes.length,
    sha256: sha256(bytes),
    objectId: prepared.objectId,
    model: prepared.model,
    configurationId: prepared.configurationId,
    sourceReferences: prepared.sources,
    claimVerificationStates: prepared.claims.map(({ name, sourceId, verificationStatus, locator }) =>
      ({ claim: name, sourceId, verificationStatus, locator })),
    units: [...new Set(prepared.claims.map(claim => claim.unit))].sort(),
    dataSnapshotHash: prepared.dataSnapshotHash,
    rightsDecisionRef: prepared.rightsDecisionRef,
    policy: {
      publicationRightsRequired: true,
      publicDisplayPermission: true,
      catalogMutation: false,
      factualVerificationPerformed: false,
      sourceLinkedDoesNotMeanVerified: true,
    },
  };
  return { ...manifest, manifestSha256: sha256(canonical(manifest)) };
}

export function buildTechnicalInfographicSvg({ data, generatedAt = new Date().toISOString() } = {}) {
  const prepared = prepare(data, generatedAt);
  const width = 1200;
  const rowHeight = 72;
  const height = 310 + prepared.claims.length * rowHeight;
  const rows = prepared.claims.map((claim, index) => {
    const y = 270 + index * rowHeight;
    const fill = index % 2 ? "#f1f5f9" : "#ffffff";
    return [
      '<rect x="44" y="' + y + '" width="1112" height="62" rx="8" fill="' + fill + '" stroke="#d5deea"/>',
      '<text x="64" y="' + (y + 24) + '" font-size="18" font-weight="700" fill="#10243a">' + xml(claim.name) + '</text>',
      '<text x="64" y="' + (y + 48) + '" font-size="16" fill="#26384d">' + xml(String(claim.value) + " " + claim.unit) + '</text>',
      '<text x="510" y="' + (y + 24) + '" font-size="14" fill="#26384d">Source: ' + xml(claim.sourceId) + '</text>',
      '<text x="510" y="' + (y + 48) + '" font-size="14" fill="#26384d">Locator: ' + xml(claim.locator) + '</text>',
      '<text x="900" y="' + (y + 24) + '" font-size="13" fill="#26384d">Verification</text>',
      '<text x="900" y="' + (y + 48) + '" font-size="14" font-weight="700" fill="#8a4b08">' + xml(claim.verificationStatus) + '</text>',
    ].join("");
  }).join("");
  const content = [
    '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="title desc" viewBox="0 0 ' + width + " " + height + '" width="' + width + '" height="' + height + '">',
    '<title id="title">' + xml(prepared.model) + ' technical infographic</title>',
    '<desc id="desc">Configuration ' + xml(prepared.configurationId) + '. Each displayed claim includes its value, unit, source, locator and verification status.</desc>',
    '<rect width="100%" height="100%" fill="#f8fafc"/>',
    '<text x="44" y="66" font-size="34" font-weight="700" fill="#10243a">' + xml(prepared.model) + '</text>',
    '<text x="44" y="108" font-size="19" fill="#334155">Configuration: ' + xml(prepared.configurationId) + '</text>',
    '<text x="44" y="142" font-size="14" fill="#475569">Generated: ' + xml(prepared.generatedAt) + '</text>',
    '<text x="44" y="178" font-size="14" fill="#475569">Rights decision: ' + xml(prepared.rightsDecisionRef) + '</text>',
    '<text x="44" y="210" font-size="13" fill="#475569">Data snapshot SHA-256: ' + xml(prepared.dataSnapshotHash) + '</text>',
    '<text x="64" y="250" font-size="14" font-weight="700" fill="#10243a">TECHNICAL CLAIM</text>',
    '<text x="510" y="250" font-size="14" font-weight="700" fill="#10243a">SOURCE AND LOCATOR</text>',
    '<text x="900" y="250" font-size="14" font-weight="700" fill="#10243a">STATUS</text>',
    rows,
    '<text x="44" y="' + (height - 20) + '" font-size="13" fill="#475569">Source-linked claims are not automatically verified. Units and configurations are not merged.</text>',
    '</svg>',
  ].join("");
  const bytes = Buffer.from(content, "utf8");
  return {
    contentType: "image/svg+xml",
    content,
    sha256: sha256(bytes),
    manifest: manifestFor(prepared, "technical-infographic-svg", "image/svg+xml", bytes),
  };
}

function winAnsiBytes(value) {
  const map = {
    "č": "c", "ć": "c", "š": "s", "ž": "z", "đ": "d",
    "Č": "C", "Ć": "C", "Š": "S", "Ž": "Z", "Đ": "D",
    "×": "x", "≤": "<=", "≥": ">=", "°": " deg", "µ": "u", "Ω": "Ohm",
    "–": "-", "—": "-", "’": "'", "“": '"', "”": '"', "…": "...",
  };
  const bytes = [];
  for (const char of String(value ?? "")) {
    if (map[char] !== undefined) {
      for (const replacement of map[char]) bytes.push(replacement.charCodeAt(0));
      continue;
    }
    const code = char.codePointAt(0);
    if (code <= 0xff && !(code >= 0x80 && code <= 0x9f)) bytes.push(code);
    else bytes.push(0x3f);
  }
  return Buffer.from(bytes);
}
function pdfHex(value) {
  return "<" + winAnsiBytes(value).toString("hex").toUpperCase() + ">";
}
function wrap(value, max = 92) {
  const words = String(value ?? "").split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    if (!word) continue;
    if (word.length > max) {
      if (line) lines.push(line);
      for (let i = 0; i < word.length; i += max) lines.push(word.slice(i, i + max));
      line = "";
      continue;
    }
    if (line && (line.length + word.length + 1) > max) {
      lines.push(line);
      line = word;
    } else line = line ? line + " " + word : word;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}
function buildPdf(pages) {
  const objects = [];
  const add = body => { objects.push(body); return objects.length; };
  const catalogId = add("");
  const pagesId = add("");
  const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const pageIds = [];
  for (const commands of pages) {
    const stream = Buffer.from(commands.join("\n") + "\n", "ascii");
    const contentId = add("<< /Length " + stream.length + " >>\nstream\n" + stream.toString("ascii") + "endstream");
    const pageId = add("<< /Type /Page /Parent " + pagesId + " 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 " + fontId + " 0 R >> >> /Contents " + contentId + " 0 R >>");
    pageIds.push(pageId);
  }
  objects[catalogId - 1] = "<< /Type /Catalog /Pages " + pagesId + " 0 R >>";
  objects[pagesId - 1] = "<< /Type /Pages /Kids [" + pageIds.map(id => id + " 0 R").join(" ") + "] /Count " + pageIds.length + " >>";
  let output = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(output, "ascii"));
    output += (i + 1) + " 0 obj\n" + objects[i] + "\nendobj\n";
  }
  const xrefOffset = Buffer.byteLength(output, "ascii");
  output += "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) output += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  output += "trailer\n<< /Size " + (objects.length + 1) + " /Root " + catalogId + " 0 R >>\nstartxref\n" + xrefOffset + "\n%%EOF\n";
  return Buffer.from(output, "ascii");
}

export function buildTechnicalReportPdf({ data, generatedAt = new Date().toISOString() } = {}) {
  const prepared = prepare(data, generatedAt);
  const pages = [];
  let commands;
  let y;
  const newPage = continuation => {
    commands = [];
    pages.push(commands);
    y = 790;
    if (continuation) {
      addText("Technical report - continued", 44, y, 9, true);
      addText("Configuration: " + prepared.configurationId, 44, y, 8);
    }
    else {
      addText(prepared.model, 44, y, 19, true);
      addText("Configuration: " + prepared.configurationId, 44, y, 10);
      addText("Generated: " + prepared.generatedAt, 44, y, 9);
      addText("PUBLIC_DISPLAY decision: " + prepared.rightsDecisionRef, 44, y, 9);
      addText("Data snapshot SHA-256: " + prepared.dataSnapshotHash, 44, y, 8);
      addText("Source references: " + prepared.sources.join(", "), 44, y, 8);
      addRule();
      addText("TECHNICAL CLAIMS - values and verification states are reproduced as supplied", 44, y, 9, true);
      y -= 8;
    }
  };
  function addText(text, x, ignoredY, size = 9, bold = false) {
    for (const line of wrap(text, size >= 16 ? 55 : 92)) {
      if (y < 78) newPage(true);
      commands.push("BT /" + (bold ? "F1" : "F1") + " " + size + " Tf 1 0 0 1 " + x + " " + y + " Tm " + pdfHex(line) + " Tj ET");
      y -= size + 5;
    }
  }
  function addRule() {
    if (y < 88) newPage(true);
    commands.push("0.65 w 44 " + (y + 2) + " m 551 " + (y + 2) + " l S");
    y -= 10;
  }
  newPage(false);
  prepared.claims.forEach((claim, index) => {
    if (y < 145) newPage(true);
    addText((index + 1) + ". " + claim.name + ": " + claim.value + " " + claim.unit, 44, y, 10, true);
    addText("Source: " + claim.sourceId + " | Locator: " + claim.locator, 58, y, 8);
    addText("Verification status: " + claim.verificationStatus, 58, y, 8);
    addRule();
  });
  for (let i = 0; i < pages.length; i++) {
    const footer = "Roboscopia | Page " + (i + 1) + " of " + pages.length + " | Source-linked does not mean independently verified.";
    pages[i].push("BT /F1 7 Tf 1 0 0 1 44 38 Tm " + pdfHex(footer) + " Tj ET");
  }
  const content = buildPdf(pages);
  return {
    contentType: "application/pdf",
    content,
    sha256: sha256(content),
    manifest: manifestFor(prepared, "technical-specification-pdf", "application/pdf", content),
  };
}
