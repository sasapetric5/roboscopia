const SVG_NS = "http://www.w3.org/2000/svg";

function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[char]);
}

function axisTravel(record) {
  const specs = Array.isArray(record?.specifications) ? record.specifications : [];
  return ["X", "Y", "Z"].flatMap((axis) => {
    const claim = specs.find((item) =>
      new RegExp("^" + axis + "\\s*[- ]axis travel$", "i").test(String(item?.name ?? "").trim())
    );
    if (!claim || typeof claim.value !== "number" || !Number.isFinite(claim.value) || claim.value <= 0 ||
        typeof claim.unit !== "string" || !claim.unit.trim()) return [];
    return [{
      axis,
      value: claim.value,
      unit: claim.unit.trim(),
      sourceId: claim.sourceId ?? claim.provenance?.sourceId ?? "source_unspecified",
      verificationStatus: claim.provenance?.verificationStatus ?? "verification_unspecified",
      qualifier: typeof claim.qualifier === "string" ? claim.qualifier : ""
    }];
  });
}

export function buildCncAxisTravelSvg(catalog, options = {}) {
  const records = Array.isArray(catalog?.records) ? catalog.records : [];
  const machines = records.map((record) => ({
    id: String(record?.id ?? ""),
    model: String(record?.model ?? ""),
    manufacturer: String(catalog.manufacturers?.find((item) => item.id === record?.manufacturerId)?.name ?? record?.manufacturerId ?? "Manufacturer unspecified"),
    configuration: String(record?.configurationScope ?? "configuration_unspecified"),
    axes: axisTravel(record)
  })).filter((machine) => machine.id && machine.model && machine.axes.length);

  if (!machines.length) return null;
  if (machines.length > 12) throw new RangeError("CNC axis chart supports at most 12 machines.");

  const width = Number.isFinite(options.width) && options.width >= 480 ? Math.min(options.width, 1440) : 960;
  const rowHeight = 150;
  const height = 72 + machines.length * rowHeight;
  const maxByUnit = new Map();
  for (const machine of machines) {
    for (const axis of machine.axes) {
      maxByUnit.set(axis.unit, Math.max(maxByUnit.get(axis.unit) ?? 0, axis.value));
    }
  }
  const colors = { X: "#72c9e8", Y: "#80dfce", Z: "#e9c98c" };
  const rows = machines.map((machine, index) => {
    const y = 58 + index * rowHeight;
    const axisRows = machine.axes.map((axis, axisIndex) => {
      const barY = y + 40 + axisIndex * 29;
      const barWidth = (axis.value / maxByUnit.get(axis.unit)) * (width - 430);
      const qualifier = axis.qualifier ? `<title>${escapeXml(axis.qualifier)}</title>` : "";
      return `<g>
        ${qualifier}
        <text x="24" y="${barY + 14}" class="axis">${axis.axis}</text>
        <rect x="54" y="${barY}" width="${barWidth}" height="18" rx="4" fill="${colors[axis.axis]}"/>
        <text x="${Math.min(62 + barWidth, width - 180)}" y="${barY + 14}" class="value">${escapeXml(axis.value)} ${escapeXml(axis.unit)}</text>
        <text x="${width - 165}" y="${barY + 14}" class="status">${escapeXml(axis.verificationStatus)} · ${escapeXml(axis.sourceId)}</text>
      </g>`;
    }).join("");
    return `<g aria-label="${escapeXml(machine.model)}">
      <text x="24" y="${y + 14}" class="model">${escapeXml(machine.manufacturer)} · ${escapeXml(machine.model)}</text>
      <text x="24" y="${y + 30}" class="config">${escapeXml(machine.configuration)}</text>
      ${axisRows}
    </g>`;
  }).join("");

  return `<svg xmlns="${SVG_NS}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="cnc-axis-title cnc-axis-desc">
    <title id="cnc-axis-title">CNC axis travel — source-linked catalog values</title>
    <desc id="cnc-axis-desc">Positive numeric X, Y and Z axis travel values are displayed per machine and configuration. Bars are scaled only against values with the same unit. Values are not combined across machines.</desc>
    <style>
      .model{fill:#eff7ff;font:600 15px system-ui,sans-serif}.config{fill:#9bb5c9;font:11px system-ui,sans-serif}
      .axis{fill:#d8e8f5;font:700 12px system-ui,sans-serif}.value{fill:#eff7ff;font:12px system-ui,sans-serif}
      .status{fill:#9bb5c9;font:10px system-ui,sans-serif}
    </style>${rows}
  </svg>`;
}
