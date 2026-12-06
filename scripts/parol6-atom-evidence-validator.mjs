const normalizeText = (value) => String(value ?? "")
  .normalize("NFKC")
  .toLowerCase()
  .replace(/[^\\p{L}\\p{N}]+/gu, " ")
  .trim()
  .replace(/\\s+/g, " ");

const toFiniteNumber = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

function numericTokens(value) {
  const matches = String(value ?? "").matchAll(/(?<![\\p{L}\\p{N}])[-+]?\\d+(?:[.,]\\d+)*(?![\\p{L}\\p{N}])/gu);
  return [...matches].map(([raw]) => {
    // Evidence values use a decimal comma or decimal point. Thousands
    // separators are deliberately not guessed because that is locale-dependent.
    if (/^[-+]?\\d{1,3}(?:,\\d{3})+$/.test(raw)) return Number(raw.replaceAll(",", ""));
    if (/^[-+]?\\d{1,3}(?:\\.\\d{3})+$/.test(raw)) return Number(raw.replaceAll(".", ""));
    return Number(raw.replace(",", "."));
  }).filter(Number.isFinite);
}

function containsExactUnit(quote, unit) {
  if (!unit) return true;
  const source = String(quote ?? "").normalize("NFKC").toLowerCase();
  const target = String(unit).normalize("NFKC").toLowerCase().trim();
  if (!target) return true;
  const escaped = target.replace(/[.*+?^${}()|[\]\\\\]/g, "\\\\$&");
  return new RegExp("(^|[^\\p{L}\\p{N}])" + escaped + "(?=$|[^\\p{L}\\p{N}])", "u").test(source);
}

const QUALIFIER_VOCABULARY = new Set([
  "flange", "tcp", "joint", "api", "standard", "pneumatic", "gripper",
  "base", "workspace", "reach", "included", "python", "commander",
  "linear", "angular", "software", "mechanically", "unlimited",
  "revolute", "petg", "steel", "typical", "approximate", "room",
  "temperature", "printed", "isolated", "emergency", "stop", "can",
  "electric", "planetary", "belts", "htd3", "limit", "switches",
  "inductive", "sensors", "encoders", "clamps", "aluminium", "profiles",
]);

function hasExactPhrase(haystack, phrase) {
  const tokens = normalizeText(haystack).split(" ").filter(Boolean);
  const wanted = normalizeText(phrase).split(" ").filter(Boolean);
  if (!wanted.length || wanted.length > tokens.length) return false;
  return tokens.some((_, index) =>
    wanted.every((token, offset) => tokens[index + offset] === token)
  );
}

export function validateParol6AtomEvidence(atom, candidate, expected = {}) {
  const reasons = [];
  if (!atom || !candidate) {
    return { status: "rejected", reasons: ["MISSING_ATOM_OR_CANDIDATE"] };
  }

  const expectedHash = typeof expected.documentSha256 === "string" ? expected.documentSha256.toLowerCase() : "";
  const candidateHash = typeof candidate.documentSha256 === "string" ? candidate.documentSha256.toLowerCase() : "";
  if (!expectedHash || candidateHash !== expectedHash) reasons.push("DOCUMENT_HASH_MISMATCH");
  if (!expected.sourceId || candidate.sourceId !== expected.sourceId) reasons.push("SOURCE_ID_MISMATCH");
  if (!expected.modelId || candidate.modelId !== expected.modelId) reasons.push("MODEL_ID_MISMATCH");
  if (!atom.specification || candidate.atomSpecification !== atom.specification) reasons.push("ATOM_SPECIFICATION_MISMATCH");

  const page = candidate.evidenceLocator?.page;
  if (!Number.isInteger(page) || page < 1) {
    reasons.push("MISSING_PAGE_LOCATOR");
  } else if (!Array.isArray(expected.allowedPages) || expected.allowedPages.length === 0) {
    reasons.push("PAGE_POLICY_MISSING");
  } else if (!expected.allowedPages.includes(page)) {
    reasons.push("PAGE_OUTSIDE_CLAIM_LOCATOR");
  }

  const rawQuote = typeof candidate.evidenceQuote === "string" ? candidate.evidenceQuote : "";
  const quote = normalizeText(rawQuote);
  if (!quote) reasons.push("MISSING_EVIDENCE_QUOTE");

  const expectedNumber = toFiniteNumber(atom.value);
  if (atom.value === null || atom.value === undefined) {
    reasons.push("ATOM_VALUE_UNRESOLVED");
  } else if (expectedNumber !== null) {
    const extractedNumber = toFiniteNumber(candidate.extractedValue);
    if (extractedNumber === null || extractedNumber !== expectedNumber) reasons.push("VALUE_MISMATCH");
    if (normalizeText(candidate.unit) !== normalizeText(atom.unit)) reasons.push("UNIT_MISMATCH");
    const quoteNumbers = numericTokens(rawQuote);
    if (!quoteNumbers.includes(expectedNumber) || !containsExactUnit(rawQuote, atom.unit)) {
      reasons.push("QUOTE_DOES_NOT_CONTAIN_VALUE_AND_UNIT");
    }
  } else {
    const expectedValue = normalizeText(atom.value);
    if (!expectedValue || !hasExactPhrase(rawQuote, expectedValue)) {
      reasons.push("QUOTE_DOES_NOT_CONTAIN_ATOM_VALUE");
    }
  }

  const qualifierTokens = normalizeText(atom.qualifier)
    .split(" ")
    .filter((token) => QUALIFIER_VOCABULARY.has(token));
  const missingQualifiers = qualifierTokens.filter((token) => !hasExactPhrase(rawQuote, token));
  if (missingQualifiers.length) reasons.push("QUALIFIER_NOT_SUPPORTED_BY_QUOTE");

  return {
    status: reasons.length === 0 ? "located_unverified" : "rejected",
    reasons,
    atomId: atom.atomId ?? null,
    candidateId: candidate.candidateId ?? null,
    reviewRequired: true,
    factualVerification: "not_performed",
    publicationEligible: false,
    catalogMutationAllowed: false,
  };
}
