import test from "node:test";
import assert from "node:assert/strict";
import { parseNumberBatch, parseNumberFallback } from "../scripts/rust-numeric-parser-adapter.mjs";

test("fallback interprets explicit en, sr and de locales", () => {
  assert.equal(parseNumberFallback("1,750", "en-US").value, 1750);
  assert.equal(parseNumberFallback("1,750", "sr-Latn").value, 1.75);
  assert.equal(parseNumberFallback("1.750", "de-DE").value, 1750);
});

test("fallback preserves ambiguity and rejects malformed grouping", () => {
  assert.equal(parseNumberFallback("1,750", null).status, "ambiguous");
  assert.equal(parseNumberFallback("12,50", "en-US").status, "invalid");
});

test("missing or broken Rust executable falls back without throwing", () => {
  const result = parseNumberBatch([{ raw: "1,750", locale: "en-US" }], { binary: "/definitely/missing/rust-parser" });
  assert.equal(result.engine, "javascript-fallback");
  assert.equal(result.results[0].value, 1750);
});

test("one batch call preserves input order and raw values", () => {
  const result = parseNumberBatch([{ raw: "1,750", locale: null }, { raw: "1,750", locale: "sr-Latn" }], { binary: "/definitely/missing/rust-parser" });
  assert.deepEqual(result.results.map(x => x.raw), ["1,750", "1,750"]);
  assert.deepEqual(result.results.map(x => x.status), ["ambiguous", "parsed"]);
});
