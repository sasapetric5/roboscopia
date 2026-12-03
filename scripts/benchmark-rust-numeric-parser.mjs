import { performance } from "node:perf_hooks";
import { parseNumberBatch, parseNumberFallback } from "./rust-numeric-parser-adapter.mjs";

const inputs = Array.from({ length: 5000 }, (_, i) => ({
  raw: i % 3 === 0 ? "1,750" : i % 3 === 1 ? "12.500,75" : "12,500.75",
  locale: i % 3 === 0 ? "sr-Latn" : i % 3 === 1 ? "de-DE" : "en-US",
}));
for (let i = 0; i < 3; i++) parseNumberFallback(inputs[i].raw, inputs[i].locale);
const jsStart = performance.now();
for (const item of inputs) parseNumberFallback(item.raw, item.locale);
const jsMs = performance.now() - jsStart;
const rustStart = performance.now();
const rust = parseNumberBatch(inputs);
const rustMs = performance.now() - rustStart;
const mismatches = rust.results.reduce((count, item, index) => count + (item.status !== parseNumberFallback(inputs[index].raw, inputs[index].locale).status || item.value !== parseNumberFallback(inputs[index].raw, inputs[index].locale).value ? 1 : 0), 0);
const report = {
  workload: inputs.length,
  jsBaselineMs: Number(jsMs.toFixed(3)),
  rustBatchWallMs: Number(rustMs.toFixed(3)),
  rustEngine: rust.engine,
  rustFallbackReason: rust.fallbackReason,
  mismatches,
  note: "Rust timing includes one Node-to-Rust process launch and JSON serialization for the complete batch; not a per-value process launch.",
};
console.log(JSON.stringify(report, null, 2));
if (rust.engine !== "rust" || mismatches !== 0) process.exitCode = 1;
