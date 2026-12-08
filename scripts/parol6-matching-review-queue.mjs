import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const sha256Pattern = /^[a-f0-9]{64}$/i;
const idFor = (matchId) => createHash("sha256").update(`parol6|matching-review|${matchId}`).digest("hex").slice(0, 24);

/**
 * Build a separate review queue for the PAROL6 pilot.
 * Cross-model comparisons remain in the matching audit but are deliberately
 * excluded from this model's human-review queue.
 */
export function buildParol6MatchingReviewQueue(matchingReport, {
  modelId = "parol6",
  documentId = "source-robotics-parol6-manual-release1-2026-a",
} = {}) {
  if (!matchingReport || !Array.isArray(matchingReport.matches)) {
    throw new Error("Evidence matching report must contain a matches array.");
  }
  const scoped = matchingReport.matches.filter((match) =>
    match?.catalog?.modelId === modelId &&
    match?.evidence?.modelId === modelId &&
    match?.evidence?.documentId === documentId
  );
  if (scoped.length === 0) {
    throw new Error("No exact model/document-scoped PAROL6 matching results were found.");
  }
  const seen = new Set();
  const items = scoped.map((match) => {
    if (typeof match.matchId !== "string" || !match.matchId.trim() ||
        typeof match.claimId !== "string" || !match.claimId.trim() ||
        typeof match.candidateId !== "string" || !match.candidateId.trim()) {
      throw new Error("A scoped matching result is missing stable match, claim or candidate identity.");
    }
    if (seen.has(match.matchId)) throw new Error("Duplicate matching result ID in PAROL6 review scope.");
    seen.add(match.matchId);
    if (!sha256Pattern.test(match.evidence.documentSha256 ?? "")) {
      throw new Error("A scoped PAROL6 result is missing a valid document SHA-256.");
    }
    return {
      id: idFor(match.matchId),
      matchId: match.matchId,
      claimId: match.claimId,
      candidateId: match.candidateId,
      modelId,
      documentId,
      documentSha256: match.evidence.documentSha256,
      sourceId: match.evidence.sourceId ?? null,
      sourceUrl: match.evidence.sourceUrl ?? null,
      evidenceLocator: match.evidence.evidenceLocator ?? null,
      field: match.field ?? null,
      catalog: match.catalog,
      evidence: match.evidence,
      matchingStatus: match.status,
      status: match.humanReview ? "in_review" : "open",
      reviewRequired: true,
      catalogMutationAllowed: false,
      automaticApproval: false,
      humanReview: match.humanReview ?? null,
    };
  });
  const counts = {
    total: items.length,
    open: items.filter((item) => item.status === "open").length,
    inReview: items.filter((item) => item.status === "in_review").length,
    valueMatchUnverified: items.filter((item) => item.matchingStatus === "value_match_unverified").length,
    nonScalarReview: items.filter((item) => item.matchingStatus === "non_scalar_review").length,
  };
  return {
    queueVersion: "1.0.0",
    queueType: "evidence_matching_review",
    modelId,
    documentId,
    generatedAt: new Date().toISOString(),
    policy: { readOnly: true, catalogMutation: false, automaticApproval: false, crossModelComparisonsExcluded: true },
    counts,
    items,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
  };
  const inputPath = resolve(option("--matching-report", "artifacts/phase1/evidence-matching-report.json"));
  const outputPath = resolve(option("--output", "artifacts/phase1/parol6-matching-review-queue.json"));
  const report = JSON.parse(await readFile(inputPath, "utf8"));
  const queue = buildParol6MatchingReviewQueue(report);
  await writeFile(outputPath, JSON.stringify(queue, null, 2) + "\n");
  process.stdout.write(JSON.stringify({ status: "REVIEW_QUEUE_READY", ...queue.counts, outputPath, catalogMutation: false, automaticApproval: false }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`PAROL6 matching review queue failed: ${error.message}\n`);
    process.exitCode = 2;
  });
}
