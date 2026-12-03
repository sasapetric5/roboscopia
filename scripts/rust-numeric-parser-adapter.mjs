import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const DEFAULT_BINARY = resolve(ROOT, "rust/numeric-parser/target/release/roboscopia-numeric-parser");

export function parseNumberFallback(raw, locale) {
  if (locale == null || locale === "") return { raw, locale: null, status: "ambiguous", value: null, reason: "LOCALE_REQUIRED" };
  const language = String(locale).replaceAll("_", "-").split("-")[0].toLowerCase();
  const decimal = language === "en" ? "." : [ "sr", "de", "fr", "es", "it", "pt", "ru", "uk", "nl", "pl", "cs", "sk", "hr", "bs", "sl", "hu", "tr" ].includes(language) ? "," : null;
  if (!decimal) return { raw, locale, status: "ambiguous", value: null, reason: "UNSUPPORTED_LOCALE" };
  const group = decimal === "." ? "," : ".";
  const value = String(raw).trim().replace(/[\u00a0\u202f]/g, " ");
  const [integer, fraction, ...extra] = value.split(decimal);
  if (extra.length || (fraction !== undefined && !/^\d+$/.test(fraction))) return { raw, locale, status: "invalid", value: null, reason: "INVALID_DECIMAL" };
  let clean = integer;
  if (integer.includes(group) || integer.includes(" ")) {
    const separator = integer.includes(group) ? group : " ";
    const chunks = integer.split(separator);
    if (chunks.length < 2 || !/^\d{1,3}$/.test(chunks[0]) || chunks.slice(1).some(x => !/^\d{3}$/.test(x))) return { raw, locale, status: "invalid", value: null, reason: "INVALID_GROUPING" };
    clean = chunks.join("");
  }
  if (!/^\d+$/.test(clean)) return { raw, locale, status: "invalid", value: null, reason: "INVALID_NUMBER" };
  const number = Number(fraction === undefined ? clean : clean + "." + fraction);
  return Number.isFinite(number)
    ? { raw, locale, status: "parsed", value: number, reason: null }
    : { raw, locale, status: "invalid", value: null, reason: "NUMBER_OUT_OF_RANGE" };
}

export function parseNumberBatch(inputs, { binary = DEFAULT_BINARY } = {}) {
  const fallback = () => inputs.map(({ raw, locale }) => parseNumberFallback(raw, locale));
  try {
    const result = spawnSync(binary, [], {
      input: JSON.stringify(inputs),
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
      timeout: 10_000,
      windowsHide: true,
    });
    if (result.error || result.status !== 0 || !result.stdout) return { engine: "javascript-fallback", results: fallback(), fallbackReason: result.error?.code ?? "RUST_PROCESS_FAILED" };
    const parsed = JSON.parse(result.stdout);
    if (!Array.isArray(parsed) || parsed.length !== inputs.length) return { engine: "javascript-fallback", results: fallback(), fallbackReason: "INVALID_RUST_RESPONSE" };
    return { engine: "rust", results: parsed, fallbackReason: null };
  } catch (error) {
    return { engine: "javascript-fallback", results: fallback(), fallbackReason: error.code ?? "RUST_ADAPTER_ERROR" };
  }
}
