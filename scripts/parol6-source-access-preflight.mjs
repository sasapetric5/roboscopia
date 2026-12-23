import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { evaluateEvidencePackageRights } from "./evidence-package-rights-adapter.mjs";

export function evaluateParol6SourceAccess({ evidencePackage, canonicalSource, now = new Date().toISOString() } = {}) {
  if (!evidencePackage || !canonicalSource) {
    return {
      schemaVersion: "1.0.0",
      status: "BLOCKED_SOURCE_OR_PACKAGE_MISSING",
      authorized: false,
      operations: [],
      reasonCodes: ["CANONICAL_SOURCE_OR_EVIDENCE_PACKAGE_MISSING"],
      networkAccessPerformed: false,
    };
  }

  const packageUrl = evidencePackage.document?.sourceUrl;
  if (typeof packageUrl !== "string" || !packageUrl ||
      typeof canonicalSource.url !== "string" || !canonicalSource.url ||
      typeof canonicalSource.canonicalUrl !== "string" || !canonicalSource.canonicalUrl ||
      packageUrl !== canonicalSource.url ||
      packageUrl !== canonicalSource.canonicalUrl) {
    return {
      schemaVersion: "1.0.0",
      status: "BLOCKED_SOURCE_OR_PACKAGE_MISMATCH",
      authorized: false,
      operations: [],
      reasonCodes: ["PACKAGE_SOURCE_URL_MISMATCH"],
      networkAccessPerformed: false,
    };
  }

  const operations = ["AUTOMATED_ACCESS", "DOWNLOAD"].map((operation) => {
    const decision = evaluateEvidencePackageRights({ evidencePackage, canonicalSource, operation, now });
    return { operation, status: decision.status, reasonCodes: decision.reasonCodes ?? [] };
  });
  const sourceAccessExplicit = canonicalSource.rights?.automatedAccessPermitted === true;
  const authorized = sourceAccessExplicit && operations.every((item) => item.status === "APPROVED");
  const reasonCodes = [
    ...(!sourceAccessExplicit ? ["SOURCE_AUTOMATED_ACCESS_NOT_EXPLICITLY_PERMITTED"] : []),
    ...operations.flatMap((item) => item.reasonCodes),
  ];

  return {
    schemaVersion: "1.0.0",
    status: authorized ? "AUTHORIZED_FOR_AUTOMATED_DOWNLOAD" : "BLOCKED_AUTOMATED_ACCESS_OR_DOWNLOAD_NOT_APPROVED",
    authorized,
    sourceId: canonicalSource.id,
    evidencePackageId: evidencePackage.id,
    operations,
    reasonCodes: [...new Set(reasonCodes)],
    networkAccessPerformed: false,
    policy: {
      automatedAccessRequiresExplicitPermission: true,
      downloadRequiresSeparateApproval: true,
      processingPermissionDoesNotImplyDownload: true,
      noSourceFetchPerformed: true,
    },
  };
}

async function main() {
  const args = process.argv.slice(2);
  const outputIndex = args.indexOf("--output");
  const outputPath = outputIndex >= 0 ? args[outputIndex + 1] : null;
  if (args.includes("--help")) {
    process.stdout.write("Usage: node scripts/parol6-source-access-preflight.mjs [--output report.json]\n");
    return;
  }
  if (outputIndex >= 0 && (!outputPath || outputPath.startsWith("--"))) {
    throw new Error("--output requires a file path.");
  }
  const [evidencePackage, db] = await Promise.all([
    readFile(resolve("data/evidence-packages/source-robotics-parol6-release1-2026-a.json"), "utf8").then(JSON.parse),
    readFile(resolve("data/robots.json"), "utf8").then(JSON.parse),
  ]);
  const matches = Array.isArray(db.sources) ? db.sources.filter((source) => source.id === evidencePackage.document?.sourceId) : [];
  const canonicalSource = matches.length === 1 ? matches[0] : null;
  const report = evaluateParol6SourceAccess({ evidencePackage, canonicalSource });
  const json = JSON.stringify(report, null, 2) + "\n";
  if (outputPath) {
    const absolute = resolve(outputPath);
    await mkdir(resolve(absolute, ".."), { recursive: true });
    await writeFile(absolute, json, "utf8");
  }
  process.stdout.write(json);
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], "file:").href) {
  main().catch((error) => {
    process.stderr.write(error.stack + "\n");
    process.exitCode = 1;
  });
}
