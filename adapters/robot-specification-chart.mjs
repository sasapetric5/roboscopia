const isFiniteNumber = value => typeof value === "number" && Number.isFinite(value);

export function buildSpecificationChartGroups(specifications = []) {
  const groups = new Map();
  for (const spec of Array.isArray(specifications) ? specifications : []) {
    if (!spec || !isFiniteNumber(spec.value)) continue;
    const unit = typeof spec.unit === "string" ? spec.unit.trim() : "";
    if (!unit) continue;
    const configurationId = typeof spec.provenance?.configurationId === "string" && spec.provenance.configurationId.trim()
      ? spec.provenance.configurationId.trim()
      : "configuration_unspecified";
    const key = JSON.stringify([configurationId, unit]);
    const group = groups.get(key) || [];
    group.push({
      name: String(spec.name || "Unnamed specification"),
      value: spec.value,
      source: typeof spec.source === "string" ? spec.source : "",
      sourceId: typeof spec.sourceId === "string" ? spec.sourceId : "",
      verificationStatus: spec.provenance?.verificationStatus || "verification_status_unavailable",
      qualifier: typeof spec.qualifier === "string" ? spec.qualifier : ""
    });
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, items]) => {
      const [configurationId, unit] = JSON.parse(key);
      return { configurationId, unit, items };
    })
    .sort((a, b) => a.configurationId.localeCompare(b.configurationId) || a.unit.localeCompare(b.unit));
}

export function formatSpecificationChartValue(value, unit) {
  if (!isFiniteNumber(value)) return "Not available";
  return unit ? value.toLocaleString("en-US") + " " + unit : value.toLocaleString("en-US");
}
