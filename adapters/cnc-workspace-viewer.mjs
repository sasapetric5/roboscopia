const SVG_NS = "http://www.w3.org/2000/svg";

function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[char]);
}

function readAxes(record) {
  const specs = Array.isArray(record?.specifications) ? record.specifications : [];
  const axes = ["X", "Y", "Z"].map((axis) => {
    const claim = specs.find((item) =>
      new RegExp("^" + axis + "\\s*[- ]axis travel$", "i").test(String(item?.name ?? "").trim())
    );
    if (!claim || typeof claim.value !== "number" || !Number.isFinite(claim.value) ||
        claim.value <= 0 || typeof claim.unit !== "string" || !claim.unit.trim()) return null;
    return {
      axis, value: claim.value, unit: claim.unit.trim(),
      sourceId: claim.sourceId ?? claim.provenance?.sourceId ?? "source_unspecified",
      verificationStatus: claim.provenance?.verificationStatus ?? "verification_unspecified",
      qualifier: typeof claim.qualifier === "string" ? claim.qualifier : ""
    };
  });
  if (axes.some((axis) => !axis)) return null;
  if (new Set(axes.map((axis) => axis.unit)).size !== 1) return null;
  return axes;
}

export function buildCncWorkspaceMachines(catalog) {
  const manufacturers = Array.isArray(catalog?.manufacturers) ? catalog.manufacturers : [];
  const records = Array.isArray(catalog?.records) ? catalog.records : [];
  const machines = records.map((record) => {
    const axes = readAxes(record);
    if (!axes || !record?.id || !record?.model) return null;
    const maker = manufacturers.find((item) => item.id === record.manufacturerId);
    return {
      id: String(record.id),
      model: String(record.model),
      manufacturer: String(maker?.name ?? record.manufacturerId ?? "Manufacturer unspecified"),
      configuration: String(record.configurationScope ?? "configuration_unspecified"),
      unit: axes[0].unit,
      axes,
      provenance: axes.map(({ axis, sourceId, verificationStatus, qualifier }) => ({
        axis, sourceId: String(sourceId), verificationStatus: String(verificationStatus), qualifier
      }))
    };
  }).filter(Boolean);
  if (machines.length > 12) throw new RangeError("CNC workspace viewer supports at most 12 machines.");
  return machines;
}

export function buildCncWorkspaceSvg(machine, options = {}) {
  if (!machine || !Array.isArray(machine.axes) || machine.axes.length !== 3 ||
      !["X", "Y", "Z"].every((axis) => machine.axes.some((item) => item.axis === axis))) {
    throw new TypeError("A CNC workspace requires explicit X, Y and Z travel values.");
  }
  const unit = String(machine.unit ?? "");
  if (!unit || machine.axes.some((axis) => axis.unit !== unit || !Number.isFinite(axis.value) || axis.value <= 0)) {
    throw new TypeError("CNC workspace axes must have positive finite values in one explicit unit.");
  }
  const width = Number.isFinite(options.width) ? Math.max(480, Math.min(1200, options.width)) : 840;
  const height = Number.isFinite(options.height) ? Math.max(320, Math.min(760, options.height)) : 480;
  const angle = Number.isFinite(options.rotation) ? Math.max(-180, Math.min(180, options.rotation)) : 35;
  const zoom = Number.isFinite(options.zoom) ? Math.max(0.7, Math.min(1.8, options.zoom)) : 1;
  const values = Object.fromEntries(machine.axes.map((axis) => [axis.axis, axis.value]));
  const max = Math.max(values.X, values.Y, values.Z);
  const dims = { x: values.X / max, y: values.Y / max, z: values.Z / max };
  const radians = angle * Math.PI / 180;
  const project = (x, y, z) => ({
    x: (x * Math.cos(radians) - y * Math.sin(radians)) * 0.72,
    y: (x * Math.sin(radians) + y * Math.cos(radians)) * 0.36 - z * 0.82
  });
  const corners = [
    [0,0,0],[dims.x,0,0],[dims.x,dims.y,0],[0,dims.y,0],
    [0,0,dims.z],[dims.x,0,dims.z],[dims.x,dims.y,dims.z],[0,dims.y,dims.z]
  ].map(([x,y,z]) => project(x,y,z));
  const minX = Math.min(...corners.map((p) => p.x)), maxX = Math.max(...corners.map((p) => p.x));
  const minY = Math.min(...corners.map((p) => p.y)), maxY = Math.max(...corners.map((p) => p.y));
  const pad = 72;
  const scale = Math.min((width - pad * 2) / Math.max(0.01, maxX - minX),
    (height - pad * 2) / Math.max(0.01, maxY - minY)) * zoom;
  const cx = width / 2, cy = height / 2;
  const point = (p) => ({ x: cx + (p.x - (minX + maxX) / 2) * scale,
    y: cy + (p.y - (minY + maxY) / 2) * scale });
  const pts = corners.map(point);
  const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  const lines = edges.map(([a,b]) =>
    `<line x1="${pts[a].x.toFixed(2)}" y1="${pts[a].y.toFixed(2)}" x2="${pts[b].x.toFixed(2)}" y2="${pts[b].y.toFixed(2)}" class="edge"/>`
  ).join("");
  const axisLabels = [
    { axis: "X", from: pts[0], to: pts[1], label: values.X },
    { axis: "Y", from: pts[1], to: pts[2], label: values.Y },
    { axis: "Z", from: pts[0], to: pts[4], label: values.Z }
  ].map(({ axis, from, to, label }) => {
    const x = (from.x + to.x) / 2, y = (from.y + to.y) / 2;
    return `<text x="${x.toFixed(2)}" y="${(y - 10).toFixed(2)}" class="axis-label">${axis}: ${escapeXml(label)} ${escapeXml(unit)}</text>`;
  }).join("");
  const status = machine.provenance.map((item) =>
    `${item.axis}: ${item.verificationStatus} · ${item.sourceId}${item.qualifier ? " · " + item.qualifier : ""}`
  ).join(" | ");
  return `<svg xmlns="${SVG_NS}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="workspace-title workspace-desc">
    <title id="workspace-title">Illustrative CNC workspace envelope — ${escapeXml(machine.model)}</title>
    <desc id="workspace-desc">A proportional wireframe envelope generated only from explicit X, Y and Z travel values. This is not a manufacturer CAD model or machine collision simulation.</desc>
    <defs><pattern id="workspace-grid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M 28 0 L 0 0 0 28" fill="none" stroke="#29445c" stroke-width="0.7"/></pattern></defs>
    <rect width="100%" height="100%" fill="url(#workspace-grid)" opacity=".55"/>
    <g>${lines}</g>${axisLabels}
    <text x="18" y="26" class="machine-label">${escapeXml(machine.manufacturer)} · ${escapeXml(machine.model)}</text>
    <text x="18" y="45" class="config-label">${escapeXml(machine.configuration)} · ${escapeXml(unit)}</text>
    <text x="18" y="${height - 16}" class="status-label">${escapeXml(status)}</text>
    <style>
      .edge{stroke:#70c9e8;stroke-width:2.2;fill:none;vector-effect:non-scaling-stroke}
      .axis-label{fill:#e8f5ff;font:600 12px system-ui,sans-serif;paint-order:stroke;stroke:#071321;stroke-width:4px;stroke-linejoin:round}
      .machine-label{fill:#eff7ff;font:700 14px system-ui,sans-serif}.config-label{fill:#9bb5c9;font:11px system-ui,sans-serif}
      .status-label{fill:#9bb5c9;font:9px system-ui,sans-serif}
    </style>
  </svg>`;
}

export function mountCncWorkspaceViewer(root, catalog, options = {}) {
  if (!root || typeof root.replaceChildren !== "function") throw new TypeError("A DOM container is required.");
  const machines = buildCncWorkspaceMachines(catalog);
  const language = options.language === "sr" ? "sr" : "en";
  const labels = language === "sr"
    ? { machine: "CNC mašina", rotation: "Rotacija", zoom: "Uvećanje", empty: "Nema mašina sa potpunim X/Y/Z hodovima u istoj jedinici.", note: "Ilustrativni radni prostor, nije fabrički CAD model niti simulacija sudara." }
    : { machine: "CNC machine", rotation: "Rotation", zoom: "Zoom", empty: "No machines have complete X/Y/Z travel values in one unit.", note: "Illustrative workspace; not a manufacturer CAD model or collision simulation." };
  const make = (tag, attrs = {}, text = "") => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    if (text) node.textContent = text;
    return node;
  };
  const shell = make("section", { class: "cnc-workspace-viewer", "aria-label": "Interactive CNC workspace viewer" });
  const controls = make("div", { class: "workspace-controls" });
  const machineLabel = make("label", {}, labels.machine);
  const select = make("select", { "aria-label": labels.machine });
  machines.forEach((machine) => {
    const option = make("option", { value: machine.id }, machine.manufacturer + " · " + machine.model + " · " + machine.configuration);
    select.append(option);
  });
  machineLabel.append(select);
  const rotationLabel = make("label", {}, labels.rotation);
  const rotation = make("input", { type: "range", min: "-180", max: "180", value: "35", step: "1", "aria-label": labels.rotation });
  rotationLabel.append(rotation);
  const zoomLabel = make("label", {}, labels.zoom);
  const zoom = make("input", { type: "range", min: "0.7", max: "1.8", value: "1", step: "0.05", "aria-label": labels.zoom });
  zoomLabel.append(zoom);
  controls.append(machineLabel, rotationLabel, zoomLabel);
  const stage = make("div", { class: "workspace-stage", "aria-live": "polite" });
  const note = make("p", { class: "workspace-note" }, labels.note);
  const render = () => {
    if (!machines.length) {
      stage.textContent = labels.empty;
      return;
    }
    const machine = machines.find((item) => item.id === select.value) ?? machines[0];
    stage.innerHTML = buildCncWorkspaceSvg(machine, {
      width: 840, height: 480, rotation: Number(rotation.value), zoom: Number(zoom.value)
    });
  };
  if (machines.length) shell.append(controls, stage, note);
  else shell.append(make("p", { class: "workspace-empty" }, labels.empty));
  root.replaceChildren(shell);
  select.addEventListener("change", render);
  rotation.addEventListener("input", render);
  zoom.addEventListener("input", render);
  render();
  return () => root.replaceChildren();
}
