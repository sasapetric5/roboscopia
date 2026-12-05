import { createHash } from "node:crypto";
import { readFile, stat, realpath, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";

const execFile = promisify(execFileCallback);
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_HTML_BYTES = 12 * 1024 * 1024;
const MAX_TEXT_BYTES = 12 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 10 * 1024 * 1024;
const PDF_TIMEOUT_MS = 30_000;

const PATTERNS = [
  { id: "mass", label: "Mass / weight", regex: /\b(?:(?:robot\s+arm|robot)?\s*(?:mass|weight))(?:\s+with\s+battery)?\s*(?:[:=–-]|\|)?\s*(\d+(?:[.,]\d+)?)\s*(kg|g|lb|lbs)\b/i },
  { id: "payload", label: "Payload", regex: /\b(?:(?:maximum|max\.?|rated|standard)\s+)?payload\s*(?:[:=–-]|\|)?\s*(≈|~)?\s*(\d+(?:[.,]\d+)?(?:\s*[–—-]\s*\d+(?:[.,]\d+)?)?)\s*(kg|g|lb|lbs)\b/i },
  { id: "speed", label: "Speed", regex: /\b(?:(?:maximum|max\.?|top)\s+)?(?:running\s+|moving\s+|TCP\s+)?speed\s*(?:[:=–-]|\|)?\s*(\d+(?:[.,]\d+)?)\s*(m\/s|km\/h|mm\/s|mph)\b/i },
  { id: "runtime", label: "Runtime", regex: /\b(?:typical\s+)?(?:runtime|run\s*time|operating\s*time|battery\s+life|battery\s+endurance)\s*(?:[:=–-]|\|)?\s*(\d+(?:[.,]\d+)?(?:\s*[–—-]\s*\d+(?:[.,]\d+)?)?)\s*(min(?:utes?)?|h(?:ours?)?)\b/i },
  { id: "battery_capacity", label: "Battery capacity / energy", regex: /\b(?:battery\s+)?(?:capacity|energy)\s*(?:[:=–-]|\|)?\s*(\d+(?:[.,]\d+)?)\s*(Wh|kWh|Ah|mAh)\b/i },
  { id: "reach", label: "Reach", regex: /\b(?:(?:working|maximum|max\.?)\s+)?reach(?:\s+to\s+(?:wrist|flange))?\s*(?:[:=–-]|\|)?\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m|in|inch(?:es)?)\b/i },
  { id: "repeatability", label: "Repeatability", regex: /\b(?:pose\s+)?repeatability\s*(?:[:=–-]|\|)?\s*(?:±|\+\/-)?\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|in)\b/i },
  { id: "degrees_of_freedom", label: "Degrees of freedom / axes", regex: /\b(?:degrees?\s+of\s+freedom|DOF|axes)\s*(?:[:=–-]|\|)?\s*(\d+)\s*(?:axes?)?\b/i },
  { id: "ingress_protection", label: "Ingress protection", regex: /\b(?:ingress\s+protection|IP\s+rating|IP)\s*(?:[:=–-]|\|)?\s*(IP\s*\d{2}[A-K]?)\b/i },
  { id: "power", label: "Power", regex: /\b(?:rated\s+)?power(?:\s+consumption)?\s*(?:[:=–-]|\|)?\s*(\d+(?:[.,]\d+)?)\s*(W|kW)\b/i },
  { id: "height", label: "Height", regex: /\b(?:overall\s+|standing\s+)?height\s*(?:[:=–-]|\|)?\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m|in)\b/i },
  { id: "dimensions", label: "Dimensions", regex: /\b(?:standing\s+)?dimensions\s*(?:[:=–-]|\|)?\s*(\d+(?:[.,]\d+)?\s*[×x]\s*\d+(?:[.,]\d+)?\s*[×x]\s*\d+(?:[.,]\d+)?)\s*(mm|cm|m)\b/i },
  { id: "torque", label: "Torque", regex: /\b(?:maximum\s+|max\.?\s+)?(?:joint\s+)?torque\s*(?:[:=–-]|\|)?\s*(\d+(?:[.,]\d+)?)\s*(N\s*[·⋅]?\s*m|kN\s*[·⋅]?\s*m)\b/i },
];

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const normalizeSpace = (value) => value.replace(/\s+/g, " ").trim();

function parseEngineeringNumber(raw) {
  if (raw.includes(",") && !raw.includes(".")) {
    const [whole, fraction] = raw.split(",");
    if (fraction.length === 3 && whole.length <= 3) return Number(whole + fraction);
    return Number(`${whole}.${fraction}`);
  }
  return Number(raw.replaceAll(",", ""));
}

function parseHttpsSource(raw) {
  if (!raw) return { value: null, issue: null };
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) {
      return { value: null, issue: "SOURCE_URL_MUST_BE_PUBLIC_HTTPS" };
    }
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
        /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[")) {
      return { value: null, issue: "SOURCE_URL_MUST_BE_PUBLIC_HTTPS" };
    }
    return { value: url.href, issue: null };
  } catch {
    return { value: null, issue: "SOURCE_URL_INVALID" };
  }
}

function extractPages(text) {
  // pdftotext emits a final form-feed after the last page; do not count it as page 403.
  const pageText = text.replace(/\f+$/g, "");
  return pageText.split("\f").map((content, index) => ({
    page: index + 1,
    text: content,
  }));
}

function findSection(lines, currentIndex) {
  for (let i = currentIndex - 1; i >= Math.max(0, currentIndex - 5); i--) {
    const candidate = normalizeSpace(lines[i]);
    if (!candidate || candidate.length > 100) continue;
    if (/^[-=_\s\d.]+$/.test(candidate)) continue;
    if (candidate.length < 90 && !/[.!?]$/.test(candidate)) return candidate;
  }
  return null;
}


const TABLE_FIELD_LABELS = [
  ["degrees of freedom", "degrees_of_freedom"],
  ["position reference", "position_reference"],
  ["power consumption", "power"],
  ["power supply", "power_supply"],
  ["operating temperature", "operating_temperature"],
  ["tool connections", "tool_connections"],
  ["inputs and outputs", "inputs_outputs"],
  ["PC connection", "pc_connection"],
  ["joint ranges", "joint_ranges"],
  ["tool, linear", "tool_speed_limits"],
  ["tool, angular", "tool_speed_limits"],
  ["CAN bus", "buses"],
  ["repeatability", "repeatability"],
  ["payload", "payload"],
  ["material", "material"],
  ["motors", "motors"],
  ["gearing", "gearing"],
  ["brakes", "brakes"],
  ["control", "control"],
  ["controller", "control"],
  ["mounting", "mounting"],
  ["buses", "buses"],
  ["reach", "reach"],
  ["weight", "mass"],
  ["mass", "mass"],
  ["I/O", "inputs_outputs"],
];

function extractLabelledTableRows(lines) {
  const rows = [];
  for (let index = 0; index < lines.length; index++) {
    const cells = lines[index].trim().split(/\s{2,}/).map((cell) => normalizeSpace(cell)).filter(Boolean);
    if (cells.length < 2) continue;
    let label = cells[0].trim();
    const valueCells = cells.slice(1);
    let consumedLabelLine = false;

    // PDF layout can wrap a left-column label independently of its value.
    if (/^operating$/i.test(label) && lines[index + 1]) {
      const nextCells = lines[index + 1].trim().split(/\s{2,}/);
      if (nextCells[0]?.trim().toLowerCase() === "temperature" && nextCells.length > 1) {
        label = "Operating temperature";
        valueCells.push(nextCells.slice(1).join(" "));
        consumedLabelLine = true;
      }
    } else if (/^tool,$/i.test(label) && /^\s*angular\s*$/.test(lines[index + 1] ?? "")) {
      label = "Tool, angular";
      consumedLabelLine = true;
    }

    let field = TABLE_FIELD_LABELS.find(([name]) => name.toLowerCase() === label.toLowerCase())?.[1];
    // Joint rows are ambiguous without their column shape: two cells are
    // joint-range rows; three or more cells are the multi-column speed table.
    if (/^joint [1-6]$/i.test(label)) {
      field = cells.length >= 3 ? "joint_speed_limits" : "joint_ranges";
    }
    if (!field) continue;

    const valueLines = [normalizeSpace(valueCells.join(" "))];
    let nextIndex = index + 1 + (consumedLabelLine ? 1 : 0);
    for (; nextIndex < lines.length; nextIndex++) {
      const continuation = lines[nextIndex];
      if (!continuation.trim()) break;
      if (!/^\s{12,}\S/.test(continuation)) break;
      valueLines.push(normalizeSpace(continuation));
    }
    const value = normalizeSpace(valueLines.join(" "));
    if (value) rows.push({ field, fieldLabel: label, value, line: index + 1, quote: normalizeSpace([label, ...valueLines].join(" | ")) });
  }
  return rows;
}


function extractParol6SpeedTableCandidates(lines, page, metadata) {
  const candidates = [];
  for (let index = 0; index < lines.length; index++) {
    const cells = lines[index].trim().split(/\\s{2,}/).map((cell) => normalizeSpace(cell)).filter(Boolean);
    if (cells.length < 4) continue;
    let label = cells[0];
    if (/^Tool,$/i.test(label) && /^\s*angular\s*$/i.test(lines[index + 1] ?? "")) {
      label = "Tool, angular";
    }
    const joint = label.match(/^Joint ([1-6])$/i);
    const toolLinear = /^Tool, linear$/i.test(label);
    const toolAngular = /^Tool, angular$/i.test(label);
    if (!joint && !toolLinear && !toolAngular) continue;

    const pythonCell = cells[1];
    const commanderCell = cells[3];
    const parseSpeed = (cell) => {
      const match = cell.match(/(\d+(?:[.,]\d+)?)\s*(°\s*\/\s*s|mm\s*\/\s*s)/i);
      if (!match) return null;
      return { value: parseEngineeringNumber(match[1]), unit: normalizeSpace(match[2]).replace(/\s+/g, "") };
    };
    const api = parseSpeed(pythonCell);
    const commander = parseSpeed(commanderCell);
    if (!api || !commander) continue;

    const specs = joint
      ? [
          [`joint_${joint[1]}_python_api_max_speed`, api, `Joint ${joint[1]}; Python API maximum speed`],
          [`joint_${joint[1]}_commander_max_speed`, commander, `Joint ${joint[1]}; Commander maximum speed`],
        ]
      : toolLinear
        ? [
            ["tool_linear_api_speed", api, "Tool linear; Python API maximum speed"],
            ["tool_linear_commander_speed", commander, "Tool linear; Commander maximum speed"],
          ]
        : [
            ["tool_angular_api_speed", api, "Tool angular; Python API maximum speed"],
            ["tool_angular_commander_speed", commander, "Tool angular; Commander maximum speed"],
          ];
    const headerContext = lines.slice(Math.max(0, index - 20), index).reverse().find((line) =>
      /Python API:\s*maximum speed/i.test(line) && /Commander:\s*maximum speed/i.test(line)
    );
    const quote = normalizeSpace([headerContext, label, ...cells.slice(1)].filter(Boolean).join(" | "));
    for (const [atomSpecification, parsed, qualifier] of specs) {
      const material = [metadata.documentSha256, page, index + 1, atomSpecification, parsed.value, parsed.unit].join("|");
      candidates.push({
        candidateId: sha256(material).slice(0, 24),
        candidateType: "technical_specification",
        field: "speed_limits",
        fieldLabel: "Speed limits",
        atomSpecification,
        extractedValue: parsed.value,
        valueQualifier: false,
        unit: parsed.unit,
        qualifier,
        exactMatch: quote,
        evidenceQuote: quote.slice(0, 500),
        evidenceLocator: { page, line: index + 1, section: "Speeds" },
        documentSha256: metadata.documentSha256,
        documentName: metadata.documentName ?? null,
        sourceUrl: metadata.sourceUrl ?? null,
        sourceId: metadata.sourceId ?? null,
        relatedSourceIds: metadata.relatedSourceIds ?? [],
        modelId: metadata.modelId ?? null,
        modelName: metadata.modelName ?? null,
        modelMentionStatus: metadata.modelMentionStatus ?? "not_checked",
        configurationId: metadata.configurationId ?? null,
        configurationMentionStatus: metadata.configurationMentionStatus ?? "not_checked",
        documentRevision: metadata.documentRevision ?? null,
        documentDate: metadata.documentDate ?? null,
        extractionMethod: "parol6_speed_table_cell",
        reviewStatus: "extracted_unverified",
        factualVerification: "not_performed",
      });
    }
  }
  return candidates;
}

function containsExactModelName(documentText, modelName) {
  if (!modelName) return null;
  const escaped = Array.from(modelName).map((character) => "\\^$.*+?()[]{}|".includes(character) ? "\\\\" + character : character).join("");
  // A suffixed variant such as H1-2 must not count as the exact H1 model.
  const pattern = new RegExp("(^|[^\\p{L}\\p{N}])" + escaped + "(?![\\p{L}\\p{N}-])", "iu");
  return pattern.test(documentText);
}
export function extractEvidenceCandidates({
  text,
  documentContentType = "text/plain",
  documentSha256,
  documentName,
  sourceUrl = null,
  sourceId = null,
  relatedSourceIds = [],
  modelId = null,
  modelName = null,
  configurationId = null,
  documentRevision = null,
  documentDate = null,
}) {
  if (typeof text !== "string" || !text.trim()) throw new Error("Extracted document text is empty.");
  if (text.length > MAX_EXTRACTED_CHARS) throw new Error("Extracted text exceeds the configured size limit.");
  const source = parseHttpsSource(sourceUrl);
  const pages = extractPages(text);
  const modelMatch = containsExactModelName(text, modelName);
  const configurationMatch = containsExactModelName(text, configurationId);
  const candidates = [];

  for (const page of pages) {
    const lines = page.text.split(/\r?\n/);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const rawLine = lines[lineIndex];
      const line = normalizeSpace(rawLine);
      if (!line) continue;
      for (const pattern of PATTERNS) {
        const match = line.match(pattern.regex);
        if (!match) continue;
        const matchedText = normalizeSpace(match[0]);
        const rawValue = pattern.id === "payload" ? match[2] : match[1];
        const isScalar = /^\d+(?:[.,]\d+)?$/.test(String(rawValue).trim());
        const value = isScalar ? parseEngineeringNumber(String(rawValue).trim()) : String(rawValue).trim();
        const unit = pattern.id === "ingress_protection" ? "" : (match[pattern.id === "payload" ? 3 : 2] ?? "");
        const valueQualifier = !isScalar || /[±≈~]/.test(matchedText);
        const candidateMaterial = [
          documentSha256 ?? sha256(text),
          page.page,
          lineIndex + 1,
          pattern.id,
          matchedText,
        ].join("|");
        candidates.push({
          candidateId: sha256(candidateMaterial).slice(0, 24),
          candidateType: "technical_specification",
          field: pattern.id,
          fieldLabel: pattern.label,
          extractedValue: pattern.id === "ingress_protection" ? match[1].replace(/\s+/g, "").toUpperCase() : value,
          valueQualifier,
          unit,
          exactMatch: matchedText,
          evidenceQuote: line.slice(0, 500),
          evidenceLocator: { page: page.page, line: lineIndex + 1, section: findSection(lines, lineIndex) },
          documentSha256: documentSha256 ?? sha256(text),
          documentName: documentName ?? null,
          sourceUrl: source.value,
          sourceId: sourceId ?? null,
          relatedSourceIds: Array.isArray(relatedSourceIds) ? relatedSourceIds : [],
          sourceUrlIssue: source.issue,
          modelId,
          modelName: modelName ?? null,
          modelMentionStatus: modelMatch === null ? "not_checked" : modelMatch ? "mention_found" : "not_found",
          configurationId,
          configurationMentionStatus: configurationMatch === null ? "not_checked" : configurationMatch ? "mention_found" : "not_found",
          documentRevision,
          documentDate,
          extractionMethod: "label_value_line_pattern",
          reviewStatus: "extracted_unverified",
          factualVerification: "not_performed",
        });
      }
    }
  }


  // Preserve complete engineering table cells (including conditions and wrapped lines).
  // When a table row is found, it replaces any narrower scalar match from the same row.
  for (const page of pages) {
    const lines = page.text.split(/\r?\n/);
    for (const row of extractLabelledTableRows(lines)) {
      const candidateMaterial = [
        documentSha256 ?? sha256(text), page.page, row.line, row.field, row.value,
      ].join("|");
      candidates.push({
        candidateId: sha256(candidateMaterial).slice(0, 24),
        candidateType: "technical_specification",
        field: row.field,
        fieldLabel: row.fieldLabel,
        extractedValue: row.value,
        valueQualifier: true,
        unit: "",
        exactMatch: row.quote,
        evidenceQuote: row.quote.slice(0, 500),
        evidenceLocator: { page: page.page, line: row.line, section: findSection(lines, row.line - 1) },
        documentSha256: documentSha256 ?? sha256(text),
        documentName: documentName ?? null,
        sourceUrl: source.value,
        sourceId: sourceId ?? null,
        relatedSourceIds: Array.isArray(relatedSourceIds) ? relatedSourceIds : [],
        sourceUrlIssue: source.issue,
        modelId,
        modelName: modelName ?? null,
        modelMentionStatus: modelMatch === null ? "not_checked" : modelMatch ? "mention_found" : "not_found",
        configurationId,
        configurationMentionStatus: configurationMatch === null ? "not_checked" : configurationMatch ? "mention_found" : "not_found",
        documentRevision,
        documentDate,
        extractionMethod: "labelled_table_row",
        reviewStatus: "extracted_unverified",
        factualVerification: "not_performed",
      });
    }
  }
  for (const page of pages) {
    const pageCandidates = extractParol6SpeedTableCandidates(page.text.split(/\\r?\\n/), page.page, {
      documentSha256: documentSha256 ?? sha256(text),
      documentName,
      sourceUrl: source.value,
      sourceId,
      relatedSourceIds,
      modelId,
      modelName,
      modelMentionStatus: modelMatch === null ? "not_checked" : modelMatch ? "mention_found" : "not_found",
      configurationId,
      configurationMentionStatus: configurationMatch === null ? "not_checked" : configurationMatch ? "mention_found" : "not_found",
      documentRevision,
      documentDate,
    });
    candidates.push(...pageCandidates);
  }

  const tableRows = new Set(candidates
    .filter((candidate) => candidate.extractionMethod === "labelled_table_row")
    .map((candidate) => candidate.evidenceLocator.page + ":" + candidate.evidenceLocator.line + ":" + candidate.field));
  const finalCandidates = candidates.filter((candidate) =>
    candidate.extractionMethod === "labelled_table_row" ||
    !tableRows.has(candidate.evidenceLocator.page + ":" + candidate.evidenceLocator.line + ":" + candidate.field)
  );

  return {
    extractionVersion: "1.2.0",
    document: {
      name: documentName ?? null,
      contentType: documentContentType,
      sha256: documentSha256 ?? sha256(text),
      sourceUrl: source.value,
      sourceId: sourceId ?? null,
      relatedSourceIds: Array.isArray(relatedSourceIds) ? relatedSourceIds : [],
      sourceUrlIssue: source.issue,
      revision: documentRevision,
      documentDate,
      pageCount: pages.length,
    },
    context: {
      modelId,
      modelName,
      modelMentionStatus: modelMatch === null ? "not_checked" : modelMatch ? "mention_found" : "not_found",
      configurationId,
      configurationMentionStatus: configurationMatch === null ? "not_checked" : configurationMatch ? "mention_found" : "not_found",
    },
    policy: {
      pdfDownloaded: false,
      sourcePageFetched: false,
      catalogMutated: false,
      factualVerificationPerformed: false,
      automaticApproval: false,
      scannedPageOcr: false,
    },
    counts: {
      pages: pages.length,
      candidates: finalCandidates.length,
      candidateFields: [...new Set(finalCandidates.map((candidate) => candidate.field))],
    },
    candidates: finalCandidates,
  };
}


const HTML_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", plusmn: "±", times: "×", deg: "°",
  micro: "µ", middot: "·", bull: "•", rsquo: "’", lsquo: "‘",
  rdquo: "”", ldquo: "“", trade: "™", copy: "©", reg: "®",
};

export function htmlToEvidenceText(html) {
  if (typeof html !== "string" || !html.trim()) throw new Error("HTML input is empty.");
  if (Buffer.byteLength(html, "utf8") > MAX_HTML_BYTES) throw new Error("HTML input exceeds the 12 MB size limit.");
  let value = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|iframe|canvas)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<tr\b[^>]*>/gi, "\n")
    .replace(/<\/(td|th)\s*>/gi, " | ")
    .replace(/<\/tr\s*>/gi, "\n")
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|section|article|header|footer|h[1-6]|li|table|ul|ol|dl|dt|dd)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  value = value.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (entity, key) => {
    if (key[0] === "#") {
      const hex = key[1]?.toLowerCase() === "x";
      const number = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isFinite(number) || number < 0 || number > 0x10ffff || (number >= 0xd800 && number <= 0xdfff)) return " ";
      return String.fromCodePoint(number);
    }
    return HTML_ENTITIES[key.toLowerCase()] ?? entity;
  });
  return value
    .replace(/[\t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function readLocalPdf(pdfPath) {
  const absolutePath = resolve(pdfPath);
  const details = await stat(absolutePath);
  if (!details.isFile()) throw new Error("PDF input must be a local regular file.");
  if (details.size < 8 || details.size > MAX_PDF_BYTES) {
    throw new Error(`PDF file size must be between 8 bytes and ${MAX_PDF_BYTES} bytes.`);
  }
  const actualPath = await realpath(absolutePath);
  const header = await readFile(actualPath, { encoding: null, flag: "r" }).then((buffer) => buffer.subarray(0, 5).toString("ascii"));
  if (header !== "%PDF-") throw new Error("Input does not have a valid PDF file signature.");
  return { actualPath, size: details.size, name: absolutePath.split(/[\\/]/).pop() };
}

async function extractPdfText(actualPath) {
  try {
    const { stdout } = await execFile("pdftotext", ["-layout", "-enc", "UTF-8", actualPath, "-"], {
      timeout: PDF_TIMEOUT_MS,
      maxBuffer: MAX_TEXT_BYTES,
      windowsHide: true,
      encoding: "utf8",
    });
    if (stdout.length > MAX_EXTRACTED_CHARS) throw new Error("Extracted text exceeds the configured size limit.");
    if (!stdout.trim()) throw new Error("No selectable text was extracted. The PDF may be scanned and require a separately approved OCR workflow.");
    return stdout;
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error("pdftotext was not found. Install Poppler utilities and ensure pdftotext is on PATH.");
    }
    if (error.killed || error.code === "ETIMEDOUT") throw new Error("PDF extraction exceeded the 30-second time limit.");
    throw new Error(`PDF text extraction failed: ${error.stderr?.toString?.().trim() || error.message}`);
  }
}

function readArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const item = argv[i];
    if (!item.startsWith("--")) throw new Error(`Unexpected argument: ${item}`);
    const key = item.slice(2);
    if (key === "help" || key === "json") {
      args[key] = true;
      continue;
    }
    const value = argv[++i];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for --${key}`);
    args[key] = value;
  }
  return args;
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write([
      "ROBOSCOPIA Technical Evidence Extraction Engine",
      "Usage:",
      '  node scripts/technical-evidence-extraction-engine.mjs --pdf "<local.pdf>" [--model-id spot] [--model-name Spot] [--configuration-id production] [--source-id src-0001] [--source-url https://manufacturer.example/manual.pdf] [--revision "Rev B"] [--document-date 2026-01-01] [--output evidence.json]',
      '  node scripts/technical-evidence-extraction-engine.mjs --text "<local-extracted.txt>" [same metadata options]',
      '  node scripts/technical-evidence-extraction-engine.mjs --html "<local-authorized-page.html>" [same metadata options]',
      "HTML input is local only; no URLs are fetched and no access controls are bypassed.",
      "PDF extraction requires the local pdftotext executable (Poppler). No URLs are downloaded.",
      "",
    ].join("\n"));
    return;
  }
  const inputCount = [args.pdf, args.text, args.html].filter(Boolean).length;
  if (inputCount !== 1) throw new Error("Provide exactly one of --pdf, --text or --html.");
  let text;
  let documentName;
  let documentSha256;
  let documentContentType = "text/plain";
  if (args.pdf) {
    const file = await readLocalPdf(args.pdf);
    text = await extractPdfText(file.actualPath);
    documentName = file.name;
    documentSha256 = sha256(await readFile(file.actualPath));
    documentContentType = "application/pdf";
  } else if (args.html) {
    const path = resolve(args.html);
    const details = await stat(path);
    if (!details.isFile() || details.size < 1 || details.size > MAX_HTML_BYTES) throw new Error("HTML input must be a non-empty regular file under 12 MB.");
    const bytes = await readFile(path);
    const html = bytes.toString("utf8");
    if (!/<(?:!doctype\s+html|html\b|head\b|body\b|table\b)/i.test(html)) throw new Error("HTML input does not contain a recognizable HTML document or table.");
    text = htmlToEvidenceText(html);
    documentName = path.split(/[\\/]/).pop();
    documentSha256 = sha256(bytes);
    documentContentType = "text/html";
  } else {
    const path = resolve(args.text);
    const details = await stat(path);
    if (!details.isFile() || details.size > MAX_TEXT_BYTES) throw new Error("Text input must be a regular file under 12 MB.");
    const bytes = await readFile(path);
    text = bytes.toString("utf8");
    documentName = path.split(/[\\/]/).pop();
    documentSha256 = sha256(bytes);
  }
  const report = extractEvidenceCandidates({
    text,
    documentSha256,
    documentName,
    documentContentType,
    sourceUrl: args["source-url"] ?? null,
    sourceId: args["source-id"] ?? null,
    modelId: args["model-id"] ?? null,
    modelName: args["model-name"] ?? null,
    configurationId: args["configuration-id"] ?? null,
    documentRevision: args.revision ?? null,
    documentDate: args["document-date"] ?? null,
  });
  const output = `${JSON.stringify(report, null, 2)}\n`;
  if (args.output) {
    const outputPath = resolve(args.output);
    await writeFile(outputPath, output, { encoding: "utf8", flag: "wx" });
    process.stdout.write(`Evidence report created: ${outputPath}\n`);
  } else {
    process.stdout.write(output);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`Technical evidence extraction failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
