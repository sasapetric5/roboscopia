import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const EXPECTED_PACKAGE_ID = "source-robotics-parol6-manual-release1-2026-a";
const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

export function buildParol6CiStatusReports(evidencePackage, generatedAt = new Date().toISOString()) {
  if (evidencePackage?.id !== EXPECTED_PACKAGE_ID) {
    throw new Error("Unexpected PAROL6 Evidence Package identity.");
  }
  const document = evidencePackage.document ?? {};
  const operations = evidencePackage.rights?.operationScope;
  if (!SHA256_PATTERN.test(document.sha256 ?? "") ||
      !Number.isInteger(document.pageCount) || document.pageCount < 1 ||
      typeof document.sourceUrl !== "string" || !document.sourceUrl.trim() ||
      !Array.isArray(operations) || !operations.includes("PROCESS") || operations.includes("DOWNLOAD")) {
    throw new Error("PAROL6 document identity or scoped processing rights are incomplete.");
  }

  const source = {
    documentId: evidencePackage.id,
    documentName: document.localFileName ?? null,
    documentSha256: document.sha256,
    pageCount: document.pageCount,
    sourceUrl: document.sourceUrl,
    revision: document.revision ?? null,
    publisher: document.publisher ?? null,
    authorizedOperations: [...operations],
  };
  const reason = "The original PAROL6 PDF is not supplied to GitHub Actions. CI must not download it. Local processing requires a lawfully held copy and the registered, scoped PROCESS permission.";

  return {
    localEvidence: {
      schemaVersion: "1.0.0",
      reportType: "parol6_local_evidence_execution",
      status: "NOT_RUN_SOURCE_NOT_PROVIDED_TO_CI",
      generatedAt,
      source,
      execution: {
        status: "not_run",
        reason,
        inputFileProvided: false,
        pdfRead: false,
        extractionPerformed: false,
        matchingPerformed: false,
      },
      counts: {
        expectedRegisteredClaims: Array.isArray(evidencePackage.extraction?.claims)
          ? evidencePackage.extraction.claims.length : null,
        extractedCandidates: null,
      },
      policy: {
        sourceDownloaded: false,
        processingPerformed: false,
        factualVerificationPerformed: false,
        automaticApproval: false,
        automaticPublication: false,
        catalogMutation: false,
      },
    },
    technicalClaimReview: {
      schemaVersion: "1.0.0",
      reportType: "parol6_technical_claim_review",
      status: "NOT_RUN_SOURCE_NOT_PROVIDED_TO_CI",
      generatedAt,
      source,
      execution: { status: "not_run", reason },
      counts: {
        expectedReviewGroups: 7,
        reviewGroupsGenerated: 0,
        extractedCandidates: null,
        factualVerificationPerformed: 0,
        valueComparisonsPerformed: 0,
        ownerApprovals: 0,
      },
      reviewGroups: [],
      policy: {
        readOnly: true,
        extractionRequired: true,
        factualVerificationPerformed: false,
        valueComparisonPerformed: false,
        routineClaimByClaimHumanReview: false,
        ownerReviewOnlyForRightsClearedQuarantineExceptions: true,
        ownerApprovalRequested: false,
        automaticApproval: false,
        automaticPublication: false,
        catalogMutation: false,
      },
    },
  };
}

export async function writeParol6CiStatusReports({
  outputDir = "artifacts/phase1",
  packagePath = "data/evidence-packages/source-robotics-parol6-release1-2026-a.json",
  generatedAt,
} = {}) {
  const evidencePackage = JSON.parse(await readFile(resolve(packagePath), "utf8"));
  const reports = buildParol6CiStatusReports(evidencePackage, generatedAt);
  const directory = resolve(outputDir);
  await mkdir(directory, { recursive: true });
  const outputs = [
    ["parol6-local-evidence-report.json", reports.localEvidence],
    ["parol6-technical-claim-review.json", reports.technicalClaimReview],
  ];
  for (const [name, report] of outputs) {
    await writeFile(resolve(directory, name), JSON.stringify(report, null, 2) + "\n", {
      encoding: "utf8", mode: 0o600,
    });
  }
  return { status: "PAROL6_SOURCE_NOT_PROVIDED_STATUS_RECORDED", outputDir: directory, files: outputs.map(([name]) => name) };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
  };
  const result = await writeParol6CiStatusReports({
    outputDir: option("--output-dir", "artifacts/phase1"),
    packagePath: option("--package", "data/evidence-packages/source-robotics-parol6-release1-2026-a.json"),
  });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write("PAROL6 CI status report failed: " + error.message + "\n");
    process.exitCode = 2;
  });
}
