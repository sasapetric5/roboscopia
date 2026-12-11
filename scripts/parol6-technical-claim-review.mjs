import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DOCUMENT_ID = "source-robotics-parol6-manual-release1-2026-a";
const DOCUMENT_SHA256 = "e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f";
const REVIEW_GROUPS = [
  {
    id: "reach", title: "Reach and tool reference point", fields: ["reach"], requiredPages: [53],
    contextPages: [], note: "Keep 408 mm to flange separate from 434 mm to the standard pneumatic gripper TCP; both are measured from the J1 axis."
  },
  {
    id: "payload", title: "Payload by workspace position", fields: ["payload"], requiredPages: [53],
    contextPages: [215], note: "Preserve 1 kg near the base and 0.5 kg across the full workspace. Page 215 says the tool is included."
  },
  {
    id: "repeatability", title: "Repeatability versus step size", fields: ["repeatability"], requiredPages: [53],
    contextPages: [72], note: "Keep 0.1 mm repeatability distinct from microstep size; the manual says a microstep is not a guaranteed position and load can make effective resolution coarser."
  },
  {
    id: "power", title: "Typical power consumption", fields: ["power"], requiredPages: [53],
    contextPages: [], note: "Retain the qualifier 'about' and 'typical'; do not relabel 40 W as maximum or rated peak power."
  },
  {
    id: "operating_temperature", title: "Operating and motor temperature context", fields: ["operating_temperature"], requiredPages: [54],
    contextPages: [73], note: "The specification says room temperature and points to motor-temperature limits. Do not infer an ambient operating range from motor-case measurements."
  },
  {
    id: "joint_ranges", title: "Joint ranges and software limits", fields: ["joint_ranges"], requiredPages: [54],
    contextPages: [58, 368], note: "Page 54 gives model-derived ranges; page 58 lists signed model limits and page 368 distinguishes software limits from mechanical stops. J6 depends on tool/cable/tube clearance."
  },
  {
    id: "speed_limits", title: "Joint and tool speed limits", fields: ["joint_speed_limits", "tool_speed_limits"], requiredPages: [54, 55],
    contextPages: [], note: "Keep Python API, Commander, acceleration, and tool linear/angular values in separate fields. The manual states the programs have different limits."
  }
];

function candidatePage(candidate) {
  return candidate?.evidenceLocator?.page;
}

export function buildParol6TechnicalClaimReview(report) {
  if (report?.documentSha256 !== DOCUMENT_SHA256) throw new Error("PAROL6 technical review requires the exact registered PDF SHA-256.");
  const candidates = report?.extractionDiagnostics?.candidates;
  if (!Array.isArray(candidates)) throw new Error("Actual PAROL6 extraction candidates are required.");
  const documentId = report.reproducibilityReport?.documentId ?? report.packageId;
  if (documentId !== DOCUMENT_ID) throw new Error("PAROL6 document identity does not match the registered release.");

  const groups = REVIEW_GROUPS.map((group) => {
    const matched = candidates.filter((candidate) =>
      group.fields.includes(candidate.field) && group.requiredPages.includes(candidatePage(candidate)));
    if (matched.length === 0) throw new Error("No extracted candidates found for technical review group: " + group.id);
    const pagesFound = [...new Set(matched.map(candidatePage))].sort((a, b) => a - b);
    const missingPages = group.requiredPages.filter((page) => !pagesFound.includes(page));
    if (missingPages.length) throw new Error("Missing required extracted page(s) for " + group.id + ": " + missingPages.join(", "));
    return {
      id: group.id,
      title: group.title,
      fields: group.fields,
      extractedCandidates: matched.map((candidate) => ({
        candidateId: candidate.candidateId,
        field: candidate.field,
        extractedValue: candidate.extractedValue,
        evidenceQuote: candidate.evidenceQuote,
        locator: candidate.evidenceLocator,
        extractionReviewStatus: candidate.reviewStatus,
      })),
      sourceLocatorCoverage: "extracted_candidates_present_at_registered_pages",
      additionalManualContextPages: group.contextPages,
      reviewerNotes: group.note,
      valueComparison: "not_performed",
      factualVerification: "not_performed",
      humanClaimApproval: "pending",
      publicationDecision: "not_decided",
    };
  });

  return {
    schemaVersion: "1.0.0",
    reportType: "parol6_technical_claim_review",
    source: {
      documentId: DOCUMENT_ID,
      documentSha256: DOCUMENT_SHA256,
      documentName: "483727036.pdf",
      revision: "2026.A",
      documentDate: "2026-11-03",
      publisher: "Source Robotics",
      sourceUrl: "https://docs.source-robotics.com/PAROL-docs/1/assets/PAROL6-manual.pdf",
    },
    generatedAt: new Date().toISOString(),
    counts: {
      reviewGroups: groups.length,
      extractedCandidates: groups.reduce((sum, group) => sum + group.extractedCandidates.length, 0),
      groupsWithRequiredLocators: groups.filter((group) => group.sourceLocatorCoverage === "extracted_candidates_present_at_registered_pages").length,
      factualVerificationPerformed: 0,
      valueComparisonsPerformed: 0,
      humanApprovals: 0,
    },
    policy: {
      readOnly: true,
      catalogMutation: false,
      automaticApproval: false,
      automaticPublication: false,
      factualVerificationPerformed: false,
      valueComparisonPerformed: false,
      humanApprovalRequired: true,
      sourceLocatorPresenceIsNotFactualVerification: true,
      contextPagesAreManualReviewAnchorsNotMachineVerifiedEvidence: true,
    },
    reviewGroups: groups,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
  };
  const input = JSON.parse(await readFile(resolve(option("--input", "artifacts/phase1/parol6-local-evidence-report.json")), "utf8"));
  const result = buildParol6TechnicalClaimReview(input);
  const output = resolve(option("--output", "artifacts/phase1/parol6-technical-claim-review.json"));
  await writeFile(output, JSON.stringify(result, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
  process.stdout.write(JSON.stringify({ status: "TECHNICAL_CLAIM_REVIEW_READY", ...result.counts, output, catalogMutation: false, automaticApproval: false }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write("PAROL6 technical claim review failed: " + error.message + "\n");
    process.exitCode = 2;
  });
}
