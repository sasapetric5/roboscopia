const norm = (value) => String(value ?? "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
const numeric = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;

export function validateParol6AtomEvidence(atom, candidate, expected = {}) {
  const reasons = [];
  if (!atom || !candidate) return { status: "rejected", reasons: ["MISSING_ATOM_OR_CANDIDATE"] };
  if (candidate.documentSha256?.toLowerCase() !== expected.documentSha256?.toLowerCase()) reasons.push("DOCUMENT_HASH_MISMATCH");
  if (candidate.sourceId !== expected.sourceId) reasons.push("SOURCE_ID_MISMATCH");
  if (candidate.modelId !== expected.modelId) reasons.push("MODEL_ID_MISMATCH");
  if (candidate.atomSpecification !== atom.specification) reasons.push("ATOM_SPECIFICATION_MISMATCH");
  if (!Number.isInteger(candidate.evidenceLocator?.page)) reasons.push("MISSING_PAGE_LOCATOR");
  if (!Number.isInteger(candidate.evidenceLocator?.page) || !expected.allowedPages?.includes(candidate.evidenceLocator.page)) reasons.push("PAGE_OUTSIDE_CLAIM_LOCATOR");
  const quote = norm(candidate.evidenceQuote);
  if (!quote) reasons.push("MISSING_EVIDENCE_QUOTE");

  if (atom.value === null || atom.value === undefined) {
    reasons.push("ATOM_VALUE_UNRESOLVED");
  } else if (numeric(atom.value) !== null) {
    if (numeric(candidate.extractedValue) === null || numeric(candidate.extractedValue) !== numeric(atom.value)) reasons.push("VALUE_MISMATCH");
    if (norm(candidate.unit) !== norm(atom.unit)) reasons.push("UNIT_MISMATCH");
    if (!quote.includes(norm(atom.value)) || (atom.unit && !quote.includes(norm(atom.unit)))) reasons.push("QUOTE_DOES_NOT_CONTAIN_VALUE_AND_UNIT");
  } else {
    const expectedValue = norm(atom.value);
    if (!expectedValue || !quote.includes(expectedValue)) reasons.push("QUOTE_DOES_NOT_CONTAIN_ATOM_VALUE");
  }

  const qualifierVocabulary = new Set(["flange", "tcp", "joint", "api", "standard", "pneumatic", "gripper", "base", "workspace", "reach", "included", "python", "commander", "linear", "angular", "software", "mechanically", "unlimited", "revolute", "petg", "steel", "typical", "approximate", "room", "temperature", "printed", "isolated", "emergency", "stop", "can", "electric", "planetary", "belts", "htd3", "limit", "switches", "inductive", "sensors", "encoders", "clamps", "aluminium", "profiles"]);
  const qualifierTokens = norm(atom.qualifier).split(" ").filter((token) => qualifierVocabulary.has(token));
  const missingQualifiers = qualifierTokens.filter((token) => !quote.includes(token));
  if (missingQualifiers.length) reasons.push("QUALIFIER_NOT_SUPPORTED_BY_QUOTE");

  return {
    status: reasons.length === 0 ? "located_unverified" : "rejected",
    reasons,
    atomId: atom.atomId,
    candidateId: candidate.candidateId ?? null,
    reviewRequired: true,
    factualVerification: "not_performed",
    publicationEligible: false,
    catalogMutationAllowed: false,
  };
}
