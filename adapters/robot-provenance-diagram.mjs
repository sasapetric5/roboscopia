/**
 * Build a compact provenance graph from one canonical robot catalog record.
 * Relationships come only from the record's manufacturer/model fields and
 * its registered source-reference list. Source references are not verification.
 */
export function buildRobotProvenanceDiagram(record) {
  if (!record || typeof record !== "object") return null;
  const manufacturer = typeof record.manufacturer === "string" ? record.manufacturer.trim() : "";
  const model = typeof record.model === "string" ? record.model.trim() : "";
  const sources = Array.isArray(record.sources) ? record.sources.filter((source) =>
    source && typeof source.url === "string" && /^https:\/\//i.test(source.url)
  ) : [];
  if (!manufacturer || !model || sources.length === 0) return null;

  return {
    title: `${model} identity and source lineage`,
    description: "Manufacturer and model identity with registered source references. Source links do not establish claim verification or reuse rights.",
    nodes: [
      { id: "manufacturer", label: manufacturer, status: "manufacturer field" },
      { id: "model", label: model, status: "catalog model identity" },
      { id: "sources", label: `${sources.length} registered source reference${sources.length === 1 ? "" : "s"}`, status: "provenance only · unverified" }
    ],
    edges: [
      { from: "manufacturer", to: "model", label: "manufacturer / model" },
      { from: "model", to: "sources", label: "source references" }
    ]
  };
}
