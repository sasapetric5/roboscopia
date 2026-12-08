/**
 * Read-only bilingual lexical search for the canonical robot catalog.
 * Search ranking is discovery assistance only; it never changes evidence,
 * verification, publication, media-rights or technical comparison decisions.
 */
const STOP = new Set([
  "i","ili","a","u","na","za","od","do","je","su","se","sa","da","koji","koja","koje",
  "mi","treba","the","and","or","for","of","to","in","on","with","is","are","what","which"
]);
const ALIASES = new Map([
  ["cobot", ["collaborative","robot"]],
  ["cobots", ["collaborative","robot"]],
  ["kolaborativni", ["collaborative"]],
  ["kolaborativna", ["collaborative"]],
  ["humanoidni", ["humanoid"]],
  ["humanoidna", ["humanoid"]],
  ["cetvoronozni", ["quadruped"]],
  ["cetvoronozna", ["quadruped"]],
  ["industrijska", ["industrial"]],
  ["robotska", ["robotic","robot"]],
  ["ruka", ["arm"]],
  ["arms", ["arm"]],
  ["robots", ["robot"]],
  ["roboti", ["robot"]],
]);
const WEIGHTS = Object.freeze({
  model: 8, manufacturer: 7, family: 5, variant: 4, category: 3,
  applications: 3, summary: 2, strengths: 1.5, limitations: 1, specifications: 1
});
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
export function normalizeSearchText(value) {
  return String(value ?? "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "dj");
}
export function tokenizeSearchText(value) {
  return normalizeSearchText(value).split(/[^a-z0-9]+/)
    .filter(token => token.length > 1 && !STOP.has(token));
}
function fields(record) {
  const specs = Array.isArray(record.specifications)
    ? record.specifications.map(spec => spec?.name).filter(Boolean) : [];
  return {
    model: [record.model],
    manufacturer: [record.manufacturer],
    family: [record.family],
    variant: [record.variant],
    category: [record.category],
    applications: Array.isArray(record.applications) ? record.applications : [],
    summary: [record.summary, record.summarySr],
    strengths: Array.isArray(record.strengths) ? record.strengths : [],
    limitations: Array.isArray(record.limitations) ? record.limitations : [],
    specifications: specs
  };
}
function expandedTokens(query) {
  const original = tokenizeSearchText(query);
  const expanded = [...original];
  for (const token of original) expanded.push(...(ALIASES.get(token) || []));
  return [...new Set(expanded)];
}
export function createRobotCatalogSearchRuntime({ database } = {}) {
  if (!plain(database) || !Array.isArray(database.records) || database.records.length === 0)
    throw new TypeError("INVALID_ROBOT_CATALOG");
  const seen = new Set();
  const documents = database.records.map((record, index) => {
    if (!plain(record) || typeof record.id !== "string" || !record.id.trim() ||
        seen.has(record.id) || typeof record.model !== "string" || typeof record.manufacturer !== "string")
      throw new TypeError("INVALID_ROBOT_CATALOG_RECORD");
    seen.add(record.id);
    const weighted = new Map();
    const sourceFields = fields(record);
    for (const [field, values] of Object.entries(sourceFields)) {
      const weight = WEIGHTS[field];
      for (const value of values) {
        for (const token of tokenizeSearchText(value))
          weighted.set(token, Math.max(weighted.get(token) || 0, weight));
      }
    }
    const exactText = normalizeSearchText([
      record.model, record.manufacturer, record.family, record.variant
    ].join(" "));
    return { id: record.id, index, weighted, exactText };
  });
  const documentFrequency = new Map();
  for (const doc of documents)
    for (const token of doc.weighted.keys())
      documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1);
  const total = documents.length;
  return Object.freeze({
    search(query, { limit = total } = {}) {
      const raw = String(query ?? "").trim();
      if (!raw) return [];
      if (!Number.isInteger(limit) || limit < 1) throw new TypeError("INVALID_SEARCH_LIMIT");
      const tokens = expandedTokens(raw);
      if (!tokens.length) return [];
      const normalizedQuery = normalizeSearchText(raw);
      const results = [];
      for (const doc of documents) {
        let score = 0;
        const matches = [];
        for (const token of tokens) {
          const weight = doc.weighted.get(token);
          if (!weight) continue;
          const df = documentFrequency.get(token) || total;
          score += weight * Math.log1p((total + 0.5) / (df + 0.5));
          matches.push(token);
        }
        if (!score) continue;
        if (doc.exactText.includes(normalizedQuery)) score += 12;
        results.push({ id: doc.id, index: doc.index, score: Number(score.toFixed(6)), matches });
      }
      return results.sort((a, b) => b.score - a.score || a.index - b.index)
        .slice(0, limit).map(({ id, score, matches }) => ({ id, score, matches }));
    },
    policy: Object.freeze({
      readOnly: true, externalNetwork: false, catalogMutation: false,
      evidenceVerification: false, publicationDecision: false, mediaRightsDecision: false,
      technicalRanking: false
    })
  });
}
