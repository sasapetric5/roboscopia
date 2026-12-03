import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { DEFAULT_BINARY, parseNumberBatch, parseNumberFallback } from "../scripts/rust-numeric-parser-adapter.mjs";

test("fallback interprets explicit en, sr and de locales", () => {
  assert.equal(parseNumberFallback("1,750", "en-US").value, 1750);
  assert.equal(parseNumberFallback("1,750", "sr-Latn").value, 1.75);
  assert.equal(parseNumberFallback("1.750", "de-DE").value, 1750);
});

test("fallback preserves ambiguity and rejects malformed grouping", () => {
  assert.equal(parseNumberFallback("1,750", null).status, "ambiguous");
  assert.equal(parseNumberFallback("12,50", "en-US").status, "invalid");
  assert.equal(parseNumberFallback("1,750", "").reason, "LOCALE_REQUIRED");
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

test("Rust and JavaScript match all result fields on edge-case corpus", { skip: !existsSync(DEFAULT_BINARY) }, () => {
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
  const rust = parseNumberBatch(corpus);
  assert.equal(rust.engine, "rust");
  assert.deepEqual(rust.results, corpus.map(({ raw, locale }) => parseNumberFallback(raw, locale)));
});
