import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { extractEvidenceCandidates } from "./technical-evidence-extraction-engine.mjs";
import { runParol6EvidencePipeline } from "./parol6-evidence-pipeline.mjs";
import { evaluateEvidencePackageRights } from "./evidence-package-rights-adapter.mjs";

const execFileAsync = promisify(execFile);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function argsFrom(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--help") { args.help = true; continue; }
    if (!["--pdf", "--output"].includes(token)) throw new Error("Supported arguments: --pdf <local.pdf> [--output <report.json>]");
    const value = argv[++i];
    if (!value || value.startsWith("--")) throw new Error("Missing value for " + token);
    args[token.slice(2)] = value;
  }
  return args;
}

export function evaluateParol6ProcessingPreflight({ evidencePackage, canonicalSource, now } = {}) {
  return evaluateEvidencePackageRights({ evidencePackage, canonicalSource, operation: "PROCESS", now });
}

export async function runLocalParol6Pipeline({ pdfPath, outputPath } = {}) {
  if (!pdfPath) throw new TypeError("A locally held PAROL6 PDF path is required.");
  const absolutePdf = resolve(pdfPath);
  const bytes = await readFile(absolutePdf);
  if (bytes.length < 8 || bytes.length > 25 * 1024 * 1024 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new Error("Input must be a valid local PDF no larger than 25 MB.");
  }
  const packagePath = resolve("data/evidence-packages/source-robotics-parol6-release1-2026-a.json");
  const databasePath = resolve("data/robots.json");
  const [evidencePackage, db] = await Promise.all([
    readFile(packagePath, "utf8").then(JSON.parse),
    readFile(databasePath, "utf8").then(JSON.parse),
  ]);
  const actualSha = sha256(bytes);
  if (actualSha !== evidencePackage.document.sha256) {
    throw new Error("Local PDF SHA-256 does not match the registered PAROL6 Evidence Package.");
  }
  const canonicalSource = db.sources.find((item) => item.id === evidencePackage.document.sourceId);
  if (!canonicalSource) throw new Error("Registered PAROL6 canonical source was not found.");
  const rightsPreflight = evaluateParol6ProcessingPreflight({ evidencePackage, canonicalSource });
  if (rightsPreflight.status !== "APPROVED") {
    throw new Error("PAROL6 extraction blocked by pre-extraction Rights Decision Engine: " +
      (rightsPreflight.reasonCodes ?? []).join(", "));
  }
  const { stdout } = await execFileAsync("pdftotext", ["-layout", "-enc", "UTF-8", absolutePdf, "-"], {
    encoding: "utf8", timeout: 30_000, maxBuffer: 12 * 1024 * 1024, windowsHide: true,
  });
  if (!stdout.trim()) throw new Error("No selectable PDF text was extracted; OCR is not enabled in this pilot.");
  const extractionReport = extractEvidenceCandidates({
    text: stdout,
    documentContentType: "application/pdf",
    documentSha256: actualSha,
    documentName: evidencePackage.document.localFileName,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    modelId: "parol6-pilot",
    modelName: "PAROL6",
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  const result = runParol6EvidencePipeline({ evidencePackage, canonicalSource, db, extractionReport });
  const report = {
    ...result,
    rightsPreflight,
    extractionDiagnostics: {
      actualPdfSha256: actualSha,
      actualPdfBytes: bytes.length,
      actualPdfPages: extractionReport.document.pageCount,
      extractionVersion: extractionReport.extractionVersion,
      candidateCount: extractionReport.counts.candidates,
      candidateFields: extractionReport.counts.candidateFields,
      candidates: extractionReport.candidates,
    },
  };
  if (outputPath) {
    const destination = resolve(outputPath);
    await writeFile(destination, JSON.stringify(report, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
    return { report, outputPath: destination };
  }
  return { report, outputPath: null };
}

async function main() {
  const args = argsFrom(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Usage: node scripts/run-parol6-evidence-pipeline.mjs --pdf <local.pdf> [--output <report.json>]\n");
    return;
  }
  const result = await runLocalParol6Pipeline({ pdfPath: args.pdf, outputPath: args.output });
  process.stdout.write(JSON.stringify({
    status: "PILOT_REPORT_GENERATED_REVIEW_REQUIRED",
    outputPath: result.outputPath,
    rightsPreflight: { status: result.report.rightsPreflight.status, operation: result.report.rightsPreflight.operation },
    extraction: result.report.extraction,
    coverage: result.report.coverage,
    policy: result.report.policy,
  }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write("PAROL6 local evidence pipeline failed: " + error.message + "\n");
    process.exitCode = 1;
  });
}
