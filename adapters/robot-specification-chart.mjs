const isFiniteNumber = value => typeof value === "number" && Number.isFinite(value);

export function buildSpecificationChartGroups(specifications = []) {
  const groups = new Map();
  for (const spec of Array.isArray(specifications) ? specifications : []) {
    if (!spec || !isFiniteNumber(spec.value)) continue;
    const unit = typeof spec.unit === "string" ? spec.unit.trim() : "";
    if (!unit) continue;
    if (spec.provenance?.configurationId) {
      // A profile-level chart must not silently mix configuration-scoped claims.
      // Configuration-specific charting is enabled only when a future caller
      // explicitly scopes the entire input to one configuration.
    }
    const group = groups.get(unit) || [];
    group.push({
      name: String(spec.name || "Unnamed specification"),
      value: spec.value,
      source: typeof spec.source === "string" ? spec.source : "",
      sourceId: typeof spec.sourceId === "string" ? spec.sourceId : "",
      verificationStatus: spec.provenance?.verificationStatus || "verification_status_unavailable",
      qualifier: typeof spec.qualifier === "string" ? spec.qualifier : ""
    });
    groups.set(unit, group);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([unit, items]) => ({ unit, items }));
}

export function formatSpecificationChartValue(value, unit) {
  if (!isFiniteNumber(value)) return "Not available";
  return unit ? value.toLocaleString("en-US") + " " + unit : value.toLocaleString("en-US");
}
