import { createHash } from "node:crypto";
import { readFile, stat, realpath, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";

const execFile = promisify(execFileCallback);
import { extractEvidenceCandidates, htmlToEvidenceText } from "./technical-evidence-extraction-core.mjs";

// Preserve the established Node-side API while the pure core is shared with Workers.
export { extractEvidenceCandidates, htmlToEvidenceText };

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_HTML_BYTES = 12 * 1024 * 1024;
const MAX_TEXT_BYTES = 12 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 10 * 1024 * 1024;
const PDF_TIMEOUT_MS = 30_000;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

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
      '  node scripts/technical-evidence-extraction-engine.mjs --pdf "<local.pdf>" [--model-id spot] [--model-name Spot] [--manufacturer-id boston-dynamics] [--configuration-id production] [--source-id src-0001] [--source-url https://manufacturer.example/manual.pdf] [--revision "Rev B"] [--document-date 2026-01-01] [--output evidence.json]',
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
    manufacturerId: args["manufacturer-id"] ?? null,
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
