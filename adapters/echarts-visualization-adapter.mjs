const TYPES = new Set(["bar", "line", "scatter", "pie"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => typeof value === "number" && Number.isFinite(value);
const nonBlank = value => typeof value === "string" && value.trim().length > 0;

function normalize(type, input) {
  if (!TYPES.has(type) || !isRecord(input) || !nonBlank(input.configurationId)) {
    throw new TypeError("CHART_TYPE_AND_CONFIGURATION_REQUIRED");
  }
  const scatter = type === "scatter";
  const unit = scatter ? null : input.unit;
  if (!scatter && !nonBlank(unit)) throw new TypeError("EXPLICIT_CHART_UNIT_REQUIRED");
  if (scatter && (!nonBlank(input.xUnit) || !nonBlank(input.yUnit))) {
    throw new TypeError("SCATTER_AXES_REQUIRE_EXPLICIT_UNITS");
  }
  if (type === "pie" && input.relationship !== "parts_of_same_whole") {
    throw new TypeError("PIE_CHART_REQUIRES_DOCUMENTED_PARTS_OF_SAME_WHOLE");
  }
  const rows = type === "line" || type === "scatter" ? input.points : input.items;
  if (!Array.isArray(rows) || rows.length === 0) throw new TypeError("CHART_DATA_REQUIRED");
  const normalized = rows.map((row, index) => {
    if (!isRecord(row) || !nonBlank(row.sourceId) || !nonBlank(row.verificationStatus)) {
      throw new TypeError("CHART_ROW_PROVENANCE_REQUIRED");
    }
    if (scatter) {
      if (!finite(row.x) || !finite(row.y)) throw new TypeError("SCATTER_POINTS_MUST_BE_FINITE");
      return { label: nonBlank(row.label) ? row.label : String(index + 1), x: row.x, y: row.y,
        sourceId: row.sourceId, verificationStatus: row.verificationStatus };
    }
    const value = type === "line" ? row.value : row.value;
    const label = type === "line" ? row.x : row.name;
    if (!finite(value) || !(nonBlank(label) || finite(label))) throw new TypeError("CHART_VALUES_AND_LABELS_REQUIRED");
    return { label: String(label), value, sourceId: row.sourceId, verificationStatus: row.verificationStatus };
  });
  return { type, configurationId: input.configurationId, unit, xUnit: input.xUnit, yUnit: input.yUnit, rows: normalized };
}

export function buildEChartsOption(type, input) {
  const data = normalize(type, input);
  const provenance = data.rows.map(row => ({ name: row.label, sourceId: row.sourceId, verificationStatus: row.verificationStatus }));
  const common = {
    animation: false,
    aria: { enabled: true, decal: { show: true } },
    tooltip: { trigger: type === "pie" ? "item" : "axis" },
    dataset: undefined,
  };
  if (type === "bar") return {
    ...common,
    grid: { containLabel: true, left: 16, right: 20, top: 28, bottom: 36 },
    xAxis: { type: "category", data: data.rows.map(row => row.label), axisLabel: { interval: 0, hideOverlap: true } },
    yAxis: { type: "value", name: data.unit, scale: true },
    series: [{ type: "bar", name: data.unit, data: data.rows.map(row => row.value), emphasis: { focus: "series" } }],
    roboscopia: { configurationId: data.configurationId, unit: data.unit, provenance },
  };
  if (type === "line") return {
    ...common,
    grid: { containLabel: true, left: 16, right: 20, top: 28, bottom: 36 },
    xAxis: { type: "category", data: data.rows.map(row => row.label), boundaryGap: false },
    yAxis: { type: "value", name: data.unit, scale: true },
    series: [{ type: "line", name: data.unit, data: data.rows.map(row => row.value), showSymbol: true, connectNulls: false }],
    roboscopia: { configurationId: data.configurationId, unit: data.unit, provenance },
  };
  if (type === "scatter") return {
    ...common,
    grid: { containLabel: true, left: 20, right: 24, top: 28, bottom: 36 },
    xAxis: { type: "value", name: data.xUnit, scale: true },
    yAxis: { type: "value", name: data.yUnit, scale: true },
    series: [{ type: "scatter", data: data.rows.map(row => [row.x, row.y]), symbolSize: 10 }],
    roboscopia: { configurationId: data.configurationId, xUnit: data.xUnit, yUnit: data.yUnit, provenance },
  };
  return {
    ...common,
    legend: { type: "scroll", bottom: 0 },
    series: [{ type: "pie", radius: ["38%", "68%"], avoidLabelOverlap: true,
      data: data.rows.map(row => ({ name: row.label, value: row.value, sourceId: row.sourceId,
        verificationStatus: row.verificationStatus })) }],
    roboscopia: { configurationId: data.configurationId, unit: data.unit, relationship: "parts_of_same_whole", provenance },
  };
}

export function buildAccessibleChartRows(type, input) {
  const data = normalize(type, input);
  return {
    type,
    configurationId: data.configurationId,
    units: type === "scatter" ? { x: data.xUnit, y: data.yUnit } : { value: data.unit },
    rows: data.rows.map(row => ({ ...row })),
    note: "Values retain their supplied verification status; source-linked claims are not automatically verified.",
  };
}

function appendFallbackTable(root, model) {
  const doc = root.ownerDocument;
  const wrapper = doc.createElement("div");
  wrapper.className = "roboscopia-chart-fallback";
  const heading = doc.createElement("p");
  heading.textContent = "Interactive chart library unavailable. Accessible data table shown instead.";
  wrapper.append(heading);
  const table = doc.createElement("table");
  const header = doc.createElement("tr");
  const columns = model.type === "scatter" ? ["Label", "X", "Y", "Source", "Verification"] :
    ["Label", "Value", "Unit", "Source", "Verification"];
  for (const label of columns) { const th = doc.createElement("th"); th.scope = "col"; th.textContent = label; header.append(th); }
  const thead = doc.createElement("thead"); thead.append(header); table.append(thead);
  const tbody = doc.createElement("tbody");
  for (const row of model.rows) {
    const tr = doc.createElement("tr");
    const values = model.type === "scatter" ? [row.label, row.x, row.y, row.sourceId, row.verificationStatus] :
      [row.label, row.value, model.units.value, row.sourceId, row.verificationStatus];
    for (const value of values) { const td = doc.createElement("td"); td.textContent = String(value); tr.append(td); }
    tbody.append(tr);
  }
  table.append(tbody); wrapper.append(table);
  const note = doc.createElement("p"); note.textContent = model.note; wrapper.append(note);
  root.replaceChildren(wrapper);
}

export function mountEChartsVisualization(root, { type, data, echarts } = {}) {
  if (!root || typeof root.replaceChildren !== "function") throw new TypeError("CHART_ROOT_REQUIRED");
  const option = buildEChartsOption(type, data);
  const accessibleModel = buildAccessibleChartRows(type, data);
  if (!echarts || typeof echarts.init !== "function") {
    appendFallbackTable(root, accessibleModel);
    return { mode: "accessible-table-fallback", dispose() {} };
  }
  const chart = echarts.init(root, null, { renderer: "svg" });
  chart.setOption(option, { notMerge: true, lazyUpdate: false });
  root.setAttribute?.("role", "img");
  root.setAttribute?.("aria-label", "Roboscopia " + type + " chart. " + accessibleModel.note);
  return { mode: "echarts", chart, dispose() { chart.dispose?.(); } };
}
