import { createHash } from "node:crypto";

const sha = value => createHash("sha256").update(value).digest("hex");
const FIELD_ALIASES = new Map([
  ["weight", "mass"], ["robot weight", "mass"], ["robot mass", "mass"],
  ["maximum payload", "payload"], ["max payload", "payload"], ["rated payload", "payload"],
  ["maximum speed", "speed"], ["top speed", "speed"], ["running speed", "speed"],
  ["pose repeatability", "repeatability"], ["degrees of freedom", "dof"],
  ["number of axes", "dof"], ["axes", "dof"]
]);

function normalizeField(value) {
  if (typeof value !== "string") return null;
  const field = value.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  return field ? (FIELD_ALIASES.get(field) ?? field) : null;
}

function normalizeUnit(value) {
  return typeof value === "string"
    ? value.normalize("NFKC").toLowerCase().replace(/[·⋅]/g, "").replace(/\s+/g, "").trim()
    : "";
}

function scalarValue(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !/^\s*[+-]?\d+(?:[.,]\d+)?\s*$/.test(value)) return null;
  return Number(value.trim().replace(",", "."));
}

function normalizeText(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Reports disagreements between claims for the same model, specification and
 * configuration. It preserves every original value/unit/locator and never
 * selects a winner, verifies a claim, or changes catalog/publication state.
 */
export function buildContradictionRegister({ claims, generatedAt = "1970-01-01T00:00:00.000Z" } = {}) {
  if (!Array.isArray(claims)) throw new TypeError("CLAIMS_MUST_BE_ARRAY");
  if (!Number.isFinite(Date.parse(generatedAt))) throw new TypeError("INVALID_GENERATED_AT");

  const seenClaimIds = new Set();
  const normalized = claims.map((claim, index) => {
    if (!claim || typeof claim !== "object" || Array.isArray(claim)) {
      throw new TypeError("INVALID_CLAIM_AT_INDEX:" + index);
    }
    const field = normalizeField(claim.specification ?? claim.field ?? claim.name);
    const modelId = typeof claim.modelId === "string" && claim.modelId.trim() ? claim.modelId.trim() : null;
    const hasExplicitConfiguration = typeof claim.configurationId === "string" && claim.configurationId.trim().length > 0;
    const configurationId = hasExplicitConfiguration ? claim.configurationId.trim() : "configuration-unspecified";
    const value = claim.value ?? claim.extractedValue ?? null;
    const unit = typeof claim.unit === "string" ? claim.unit : "";
    const number = scalarValue(value);
    const unitKey = normalizeUnit(unit);
    const valueKey = number === null ? normalizeText(value) : String(number);
    const reasonCodes = [];
    if (seenClaimIds.has(typeof claim.claimId === "string" ? claim.claimId.trim() : "")) {
      throw new Error("DUPLICATE_CLAIM_ID:" + claim.claimId);
    }
    if (typeof claim.claimId === "string" && claim.claimId.trim()) seenClaimIds.add(claim.claimId.trim());
    if (!modelId) reasonCodes.push("MODEL_ID_MISSING");
    if (!field) reasonCodes.push("SPECIFICATION_FIELD_MISSING");
    if (value === null || value === undefined || String(value).trim() === "") reasonCodes.push("CLAIM_VALUE_MISSING");
    return {
      index,
      id: typeof claim.claimId === "string" && claim.claimId.trim()
        ? claim.claimId.trim()
        : typeof claim.candidateId === "string" && claim.candidateId.trim()
          ? claim.candidateId.trim() : "claim-index-" + index,
      modelId,
      specification: field,
      configurationId,
      hasExplicitConfiguration,
      value,
      unit,
      number,
      unitKey,
      valueKey,
      qualifier: claim.qualifier ?? claim.valueQualifier ?? null,
      sourceId: claim.sourceId ?? null,
      documentSha256: claim.documentSha256 ?? claim.documentSha ?? null,
      evidenceLocator: claim.evidenceLocator ?? claim.locator ?? null,
      reasonCodes
    };
  });

  const groupsByKey = new Map();
  for (const item of normalized) {
    if (item.reasonCodes.length) continue;
    const key = [item.modelId, item.specification, item.configurationId].join("|");
    if (!groupsByKey.has(key)) groupsByKey.set(key, []);
    groupsByKey.get(key).push(item);
  }

  const groups = [];
  for (const [key, items] of groupsByKey) {
    if (items.length < 2) continue;
    const distinctValues = new Set(items.map(item => item.unitKey + "|" + item.valueKey));
    if (distinctValues.size < 2) continue;
    const units = new Set(items.map(item => item.unitKey));
    const allScalar = items.every(item => item.number !== null);
    const sameUnit = units.size === 1;
    const sameExplicitConfiguration = items.every(item => item.hasExplicitConfiguration);
    const comparable = allScalar && sameUnit && !items.some(item => item.qualifier) && sameExplicitConfiguration;
    const status = comparable ? "potential_conflict" : "comparison_required";
    const groupId = "conflict-" + sha(key).slice(0, 24);
    groups.push({
      groupId,
      modelId: items[0].modelId,
      specification: items[0].specification,
      configurationId: items[0].configurationId,
      status,
      reasonCodes: comparable
        ? ["SAME_SCOPE_DIFFERENT_SCALAR_VALUES"]
        : !sameExplicitConfiguration
          ? ["CONFIGURATION_SCOPE_UNSPECIFIED"]
          : ["VALUES_REQUIRE_UNIT_OR_QUALIFIER_REVIEW"],
      claimCount: items.length,
      values: items.map(item => ({
        claimId: item.id,
        value: item.value,
        unit: item.unit,
        qualifier: item.qualifier,
        sourceId: item.sourceId,
        documentSha256: item.documentSha256,
        evidenceLocator: item.evidenceLocator
      }))
    });
  }

  const groupByClaim = new Map();
  for (const group of groups) {
    for (const value of group.values) {
      if (!groupByClaim.has(value.claimId)) groupByClaim.set(value.claimId, []);
      groupByClaim.get(value.claimId).push(group.groupId);
    }
  }

  const claimResults = normalized.map(item => ({
    claimId: item.id,
    status: item.reasonCodes.length ? "quarantined" :
      groupByClaim.has(item.id) ? groups.find(group => group.groupId === groupByClaim.get(item.id)[0]).status : "no_conflict_detected",
    conflictGroupIds: groupByClaim.get(item.id) ?? [],
    reasonCodes: item.reasonCodes
  }));

  return {
    schemaVersion: "1.0.0",
    generatedAt,
    counts: {
      claims: claims.length,
      reconciledClaims: claimResults.length,
      quarantinedClaims: claimResults.filter(item => item.status === "quarantined").length,
      conflictGroups: groups.filter(item => item.status === "potential_conflict").length,
      comparisonRequiredGroups: groups.filter(item => item.status === "comparison_required").length
    },
    groups,
    claims: claimResults,
    policy: {
      rawValuesAndUnitsPreserved: true,
      automaticWinnerSelection: false,
      claimVerificationPerformed: false,
      sourceRegistryMutationAllowed: false,
      evidenceRegistryMutationAllowed: false,
      catalogMutationAllowed: false,
      publicationAllowed: false
    }
  };
}
