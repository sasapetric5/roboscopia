import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const FIELD_ALIASES = new Map([
  ["degrees of freedom", "degrees_of_freedom"], ["reach", "reach"],
  ["payload", "payload"], ["repeatability", "repeatability"],
  ["weight", "mass"], ["mass", "mass"], ["material", "material"],
  ["motors", "motors"], ["gearing", "gearing"],
  ["position reference", "position_reference"], ["brakes", "brakes"],
  ["power supply", "power_supply"], ["power consumption", "power"],
  ["controller", "control"], ["pc connection", "pc_connection"],
  ["inputs and outputs", "inputs_outputs"], ["buses", "buses"],
  ["tool connections", "tool_connections"], ["mounting", "mounting"],
  ["operating temperature", "operating_temperature"],
  ["joint ranges", "joint_ranges"], ["speed limits", "speed_limits"],
]);
const normalize = (value) => String(value ?? "").normalize("NFKC").toLowerCase()
  .replace(/[^\\p{L}\\p{N}]+/gu, " ").trim().replace(/\\s+/g, " ");
function locatorPages(locator) {
  if (locator && typeof locator === "object" && Number.isInteger(locator.page)) return [locator.page];
  const pages = new Set();
  for (const match of String(locator ?? "").matchAll(/p{1,2}\\.\\s*(\\d+)(?:\\s*[–-]\\s*(\\d+))?/gi)) {
    const end = Math.min(Number(match[2] ?? match[1]), Number(match[1]) + 20);
    for (let page = Number(match[1]); page <= end; page++) pages.add(page);
  }
  return [...pages];
}
function reproducibilityStatus(item, report) {
  if (!report || report.status === "NOT_RUN_SOURCE_NOT_IN_REPOSITORY") return "not_run";
  const field = FIELD_ALIASES.get(normalize(item.field)) ?? normalize(item.field).replace(/ /g, "_");
  const pages = locatorPages(item.evidenceLocator);
  const matches = (report.items ?? []).filter((entry) => {
    const candidateField = FIELD_ALIASES.get(normalize(entry.field)) ?? normalize(entry.field).replace(/ /g, "_");
    return candidateField === field && entry.expectedPages?.some((page) => pages.includes(page));
  });
  if (matches.length !== 1) return "unmatched_or_ambiguous";
  return matches[0].locatorStatus === "candidate_at_registered_locator"
    ? "candidate_at_registered_locator" : "candidate_missing_at_registered_locator";
}

export function buildParol6ReviewWorkstreams(queue, reproducibilityReport = null) {
  if (!Array.isArray(queue?.items) || queue.items.length !== 21) {
    throw new Error("Expected the exact 21-item PAROL6 matching review queue.");
  }
  const seen = new Set();
  const items = queue.items.map((item) => {
    if (!item.matchId || seen.has(item.matchId)) throw new Error("Missing or duplicate PAROL6 match identity.");
    seen.add(item.matchId);
    let workstream;
    if (item.matchingStatus === "value_match_unverified") workstream = "scalar_value_and_unit_review";
    else if (item.matchingStatus === "non_scalar_review") workstream = "contextual_technical_review";
    else throw new Error("Unexpected PAROL6 matching status; refusing to silently classify: " + item.matchingStatus);
    return {
      ...item,
      workstream,
      locatorReproducibility: reproducibilityStatus(item, reproducibilityReport),
      factualVerification: "not_performed",
      humanClaimApproval: "pending",
      catalogMutationAllowed: false,
      automaticApproval: false,
    };
  });
  const counts = {
    total: items.length,
    scalarValueAndUnitReview: items.filter((x) => x.workstream === "scalar_value_and_unit_review").length,
    contextualTechnicalReview: items.filter((x) => x.workstream === "contextual_technical_review").length,
    locatorReproducibilityNotRun: items.filter((x) => x.locatorReproducibility === "not_run").length,
    locatorReproducibilityMatched: items.filter((x) => x.locatorReproducibility === "candidate_at_registered_locator").length,
    locatorReproducibilityUnmatchedOrAmbiguous: items.filter((x) => ["unmatched_or_ambiguous", "candidate_missing_at_registered_locator"].includes(x.locatorReproducibility)).length,
  };
  if (counts.scalarValueAndUnitReview !== 14 || counts.contextualTechnicalReview !== 7) {
    throw new Error("PAROL6 review workstream counts differ from the expected 14/7 split.");
  }
  return {
    schemaVersion: "1.0.0",
    reportType: "parol6_review_workstreams",
    generatedAt: new Date().toISOString(),
    sourceQueue: { modelId: queue.modelId, documentId: queue.documentId, total: queue.counts?.total ?? queue.items.length },
    reproducibilityReportStatus: reproducibilityReport?.status ?? "NOT_SUPPLIED",
    counts,
    policy: {
      readOnly: true, catalogMutation: false, automaticApproval: false,
      factualVerificationPerformed: false, humanClaimApproval: "pending",
      matchingStatusIsNotApproval: true, locatorMatchIsNotValueVerification: true,
    },
    workstreams: {
      scalarValueAndUnitReview: items.filter((x) => x.workstream === "scalar_value_and_unit_review"),
      contextualTechnicalReview: items.filter((x) => x.workstream === "contextual_technical_review"),
    },
  };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
  };
  const queue = JSON.parse(await readFile(resolve(option("--queue", "artifacts/phase1/parol6-matching-review-queue.json")), "utf8"));
  const reproPath = option("--reproducibility-report", "artifacts/phase1/parol6-pdf-reproducibility.json");
  let repro = null;
  try { repro = JSON.parse(await readFile(resolve(reproPath), "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const report = buildParol6ReviewWorkstreams(queue, repro);
  const json = JSON.stringify(report, null, 2) + "\\n";
  const output = resolve(option("--output", "artifacts/phase1/parol6-review-workstreams.json"));
  await writeFile(output, json);
  process.stdout.write(JSON.stringify({ status: "REVIEW_WORKSTREAMS_READY", ...report.counts, output, catalogMutation: false, automaticApproval: false }, null, 2) + "\\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { process.stderr.write("PAROL6 review workstreams failed: " + error.message + "\\n"); process.exitCode = 2; });
}
