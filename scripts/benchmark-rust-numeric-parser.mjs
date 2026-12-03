import { performance } from "node:perf_hooks";
import { parseNumberBatch, parseNumberFallback } from "./rust-numeric-parser-adapter.mjs";

const corpus = [
  { raw: "1,750", locale: "en-US" },
  { raw: "1.750,25", locale: "sr-Latn" },
  { raw: "12.500,75", locale: "de-DE" },
  { raw: "12\u202f500,75", locale: "fr-FR" },
  { raw: "12\u00a0500,75", locale: "sr-RS" },
  { raw: "12500", locale: "en" },
  { raw: "1.2x", locale: "en-US" },
  { raw: "12,50", locale: "en-US" },
  { raw: "1,2", locale: null },
  { raw: "1,2", locale: "" },
  { raw: "1,2", locale: "xx-ZZ" },
  { raw: "  ", locale: "en-US" },
  { raw: "-12.5", locale: "en-US" },
  { raw: "1.2.3", locale: "en-US" },
  { raw: "1 234,5", locale: "fr-FR" },
  { raw: "1.234 567,5", locale: "de-DE" },
];
const inputs = Array.from({ length: 5000 }, (_, index) => corpus[index % corpus.length]);
const warmupRuns = 2;
const measuredRuns = 7;
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function measureJavaScript() {
  const start = performance.now();
  const results = inputs.map(({ raw, locale }) => parseNumberFallback(raw, locale));
  return { elapsedMs: performance.now() - start, results };
}
function measureRust() {
  const start = performance.now();
  const result = parseNumberBatch(inputs);
  return { elapsedMs: performance.now() - start, ...result };
}

for (let i = 0; i < warmupRuns; i++) {
  measureJavaScript();
  measureRust();
}

const jsTimes = [];
const rustTimes = [];
let lastRust;
for (let i = 0; i < measuredRuns; i++) {
  jsTimes.push(measureJavaScript().elapsedMs);
  lastRust = measureRust();
  rustTimes.push(lastRust.elapsedMs);
}
const expected = inputs.map(({ raw, locale }) => parseNumberFallback(raw, locale));
const mismatches = lastRust.results.reduce((count, item, index) => {
  const reference = expected[index];
  return count + (item.raw !== reference.raw || item.locale !== reference.locale ||
    item.status !== reference.status || item.value !== reference.value ||
    item.reason !== reference.reason ? 1 : 0);
}, 0);
const jsMedian = median(jsTimes);
const rustMedian = median(rustTimes);
const report = {
  workload: inputs.length,
  corpusCases: corpus.length,
  warmupRuns,
  measuredRuns,
  jsMedianMs: Number(jsMedian.toFixed(3)),
  jsMinMs: Number(Math.min(...jsTimes).toFixed(3)),
  jsMaxMs: Number(Math.max(...jsTimes).toFixed(3)),
  rustBatchMedianMs: Number(rustMedian.toFixed(3)),
  rustBatchMinMs: Number(Math.min(...rustTimes).toFixed(3)),
  rustBatchMaxMs: Number(Math.max(...rustTimes).toFixed(3)),
  rustEngine: lastRust.engine,
  rustFallbackReason: lastRust.fallbackReason,
  mismatches,
  speedupPercent: Number(((jsMedian / rustMedian - 1) * 100).toFixed(2)),
  note: "Rust timing includes one Node-to-Rust process launch and JSON serialization for the complete batch. Full result fields are compared. This is a single-runner microbenchmark, not a production throughput guarantee."
};
console.log(JSON.stringify(report, null, 2));
if (lastRust.engine !== "rust" || mismatches !== 0) process.exitCode = 1;
