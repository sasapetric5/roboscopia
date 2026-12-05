import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EvidenceJobLedger } from "./evidence-job-ledger.mjs";
import { enqueueParol6EvidenceJob, createEvidenceJobQueue } from "./evidence-job-queue.mjs";

function parseArgs(argv) {
  const options = { ledgerRoot: ".roboscopia/evidence-jobs", outputDir: "artifacts/parol6", maxAttempts: 3 };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--enqueue-only") { options.enqueueOnly = true; continue; }
    if (token === "--run-next") { options.runNext = true; continue; }
    if (token === "--recover-only") { options.recoverOnly = true; continue; }
    if (token === "--drain") { options.drain = true; continue; }
    if (token === "--help") { options.help = true; continue; }
    const key = ({ "--pdf": "pdfPath", "--ledger": "ledgerRoot", "--output-dir": "outputDir",
      "--package": "packagePath", "--max-attempts": "maxAttempts" })[token];
    if (!key || !argv[i + 1] || argv[i + 1].startsWith("--")) throw new Error("Invalid or incomplete argument: " + token);
    options[key] = key === "maxAttempts" ? Number(argv[++i]) : argv[++i];
  }
  if (options.maxAttempts < 1 || options.maxAttempts > 8 || !Number.isSafeInteger(options.maxAttempts)) {
    throw new Error("--max-attempts must be an integer from 1 to 8.");
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write([
      "PAROL6 evidence job runner",
      "  --pdf <local.pdf> [--ledger <dir>] [--output-dir <dir>] [--max-attempts 3]",
      "  --enqueue-only | --run-next | --recover-only | --drain",
      "A PDF must match the SHA-256 registered in the PAROL6 Evidence Package.",
      "",
    ].join("\n"));
    return;
  }
  const ledger = await new EvidenceJobLedger({ rootDir: options.ledgerRoot }).initialize();
  const queue = createEvidenceJobQueue({ ledger });
  if (options.recoverOnly) {
    const recovered = await queue.recover();
    process.stdout.write(JSON.stringify({ recovered, audit: await ledger.verifyAuditChain() }, null, 2) + "\n");
    return;
  }
  let job = null;
  if (options.pdfPath) {
    job = await enqueueParol6EvidenceJob({
      pdfPath: options.pdfPath, ledgerRoot: options.ledgerRoot,
      outputDir: options.outputDir, maxAttempts: options.maxAttempts,
      ...(options.packagePath ? { packagePath: options.packagePath } : {}),
    });
  } else if (!options.runNext) {
    throw new Error("Supply --pdf to enqueue a job or --run-next to process an existing queue.");
  }
  if (options.enqueueOnly) {
    process.stdout.write(JSON.stringify({ queued: true, jobId: job.jobId, status: job.state.status }, null, 2) + "\n");
    return;
  }
  const recovered = await queue.recover();
  if (options.drain) {
    const drained = await queue.runUntilIdle({ maxExecutions: 8, waitForRetries: true });
    const result = drained.results.at(-1) ?? { executed: false, reason: "QUEUE_EMPTY" };
    process.stdout.write(JSON.stringify({
      jobId: job?.jobId ?? null, recovered, drained, result,
      audit: await ledger.verifyAuditChain(),
    }, null, 2) + "\n");
    return;
  }
  const result = await queue.runNext();
  process.stdout.write(JSON.stringify({ jobId: job?.jobId ?? null, recovered, result, audit: await ledger.verifyAuditChain() }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write("Evidence job runner failed: " + error.message + "\n");
    process.exitCode = 1;
  });
}
