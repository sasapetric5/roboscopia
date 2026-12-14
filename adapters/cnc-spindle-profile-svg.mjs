const SVG_NS = "http://www.w3.org/2000/svg";

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[char]);
}

const METRICS = [
  { id: "speed", label: "Spindle speed", aliases: ["maximum spindle speed", "spindle speed"] },
  { id: "power", label: "Spindle power", aliases: ["maximum spindle power", "spindle motor power"] },
  { id: "torque", label: "Spindle torque", aliases: ["maximum spindle torque", "spindle torque"] }
];
const NUMERIC_RANGE = /^[0-9][0-9,. ]*(?:[–—-][0-9][0-9,. ]*)?(?:\/[0-9][0-9,. ]*)?$/;

/**
 * Display spindle claims as independent metric tiles.
 * No common scale is used because speed, power and torque are unlike quantities.
 */
export function buildCncSpindleProfileSvg(catalog, options = {}) {
  const records = Array.isArray(catalog?.records) ? catalog.records : [];
  const sr = options.language === "sr";
  const labels = sr ? { speed: "Brzina vretena", power: "Snaga vretena", torque: "Obrtni moment vretena", title: "Profili karakteristika CNC vretena", desc: "Pozitivne vrednosti brzine, snage i obrtnog momenta vretena po mašini. Vrednosti i eksplicitni opsezi prikazani su bez konverzije; jedinica, izvor i status provere ostaju sačuvani." } : { speed: "Spindle speed", power: "Spindle power", torque: "Spindle torque", title: "CNC spindle capability profiles", desc: "Positive spindle speed, power and torque claims per machine. Numeric values and explicitly supplied numeric ranges are shown without conversion; each preserves its unit, source and verification state." };
  const profiles = records.map((record) => {
    const manufacturer = catalog.manufacturers?.find((item) => item.id === record?.manufacturerId)?.name
      ?? record?.manufacturerId ?? "Manufacturer unspecified";
    const specifications = Array.isArray(record?.specifications) ? record.specifications : [];
    const metrics = METRICS.flatMap((metric) => {
      const claim = specifications.find((item) =>
        metric.aliases.includes(String(item?.name ?? "").trim().toLowerCase())
      );
      const displayValue = typeof claim?.value === "number" && Number.isFinite(claim.value) && claim.value > 0
        ? String(claim.value)
        : typeof claim?.value === "string" && claim.value.trim().length <= 48 &&
          NUMERIC_RANGE.test(claim.value.trim()) && /[0-9]/.test(claim.value)
          ? claim.value.trim()
          : "";
      if (!claim || !displayValue || typeof claim.unit !== "string" || !claim.unit.trim()) return [];
      return [{
        ...metric,
        value: displayValue,
        unit: claim.unit.trim(),
        sourceId: claim.sourceId ?? claim.provenance?.sourceId ?? "source_unspecified",
        verificationStatus: claim.verificationStatus ?? claim.provenance?.verificationStatus ?? "verification_unspecified",
        qualifier: typeof claim.qualifier === "string" ? claim.qualifier : ""
      }];
    });
    return {
      id: String(record?.id ?? ""),
      model: String(record?.model ?? ""),
      manufacturer: String(manufacturer),
      configuration: String(record?.configurationScope ?? "configuration_unspecified"),
      metrics
    };
  }).filter((profile) => profile.id && profile.model && profile.metrics.length);

  if (!profiles.length) return null;
  if (profiles.length > 12) throw new RangeError("CNC spindle profile supports at most 12 machines.");

  const width = Number.isFinite(options.width) && options.width >= 480 ? Math.min(options.width, 1440) : 960;
  const columns = 3;
  const tileWidth = (width - 64) / columns;
  const rowHeight = 166;
  const height = 76 + profiles.length * rowHeight;
  const rows = profiles.map((profile, index) => {
    const y = 54 + index * rowHeight;
    const tiles = profile.metrics.map((metric, metricIndex) => {
      const x = 24 + metricIndex * (tileWidth + 8);
      return `<g>
        <rect class="tile" x="${x}" y="${y + 48}" width="${tileWidth}" height="98" rx="9"/>
        <text class="metric" x="${x + 12}" y="${y + 70}">${esc(metric.label)}</text>
        <text class="value" x="${x + 12}" y="${y + 99}">${esc(metric.value)} ${esc(metric.unit)}</text>
        <text class="status" x="${x + 12}" y="${y + 119}">${esc(metric.verificationStatus)}</text>
        <text class="source" x="${x + 12}" y="${y + 136}">${esc(metric.sourceId)}</text>
        ${metric.qualifier ? `<text class="source" x="${x + 12}" y="${y + 153}">${esc(metric.qualifier)}</text>` : ""}
      </g>`;
    }).join("");
    return `<g>
      <text class="model" x="24" y="${y + 16}">${esc(profile.manufacturer)} · ${esc(profile.model)}</text>
      <text class="config" x="24" y="${y + 34}">${esc(profile.configuration)}</text>
      ${tiles}
    </g>`;
  }).join("");

  return `<svg xmlns="${SVG_NS}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="spindle-title spindle-desc">
    <title id="spindle-title">CNC spindle capability profiles</title>
    <desc id="spindle-desc">Positive spindle speed, power and torque claims per machine. Numeric values and explicitly supplied numeric ranges are shown without conversion; each preserves its unit, source and verification state.</desc>
    <style>
      .model{fill:#eff7ff;font:600 15px system-ui,sans-serif}.config{fill:#9bb5c9;font:11px system-ui,sans-serif}
      .tile{fill:#102a40;stroke:#426985;stroke-width:1.2}.metric{fill:#a9c8dd;font:12px system-ui,sans-serif}
      .value{fill:#eff7ff;font:700 19px system-ui,sans-serif}.status{fill:#e9c98c;font:10px system-ui,sans-serif}
      .source{fill:#9bb5c9;font:10px system-ui,sans-serif}
    </style>${rows}
  </svg>`;
}
