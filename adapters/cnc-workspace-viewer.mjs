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


export function buildCncWorkspace3DGeometry(machine) {
  if (!machine || !Array.isArray(machine.axes) || machine.axes.length !== 3 ||
      !["X", "Y", "Z"].every((axis) => machine.axes.some((item) => item.axis === axis))) {
    throw new TypeError("A 3D CNC workspace requires explicit X, Y and Z travel values.");
  }
  const unit = String(machine.unit ?? "");
  if (!unit || machine.axes.some((axis) => axis.unit !== unit || !Number.isFinite(axis.value) || axis.value <= 0)) {
    throw new TypeError("3D workspace axes must have positive finite values in one explicit unit.");
  }
  const values = Object.fromEntries(machine.axes.map((axis) => [axis.axis, axis.value]));
  const max = Math.max(values.X, values.Y, values.Z);
  return {
    dimensions: { x: values.X / max, y: values.Y / max, z: values.Z / max },
    values, unit,
    provenance: machine.provenance.map((item) => ({ ...item })),
    label: machine.manufacturer + " · " + machine.model,
    configuration: machine.configuration
  };
}

function drawWorkspace3D(canvas, model, camera) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  const width = Math.max(320, Math.round(canvas.clientWidth || 840));
  const height = Math.max(300, Math.round(width * 0.57));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#081827";
  ctx.fillRect(0, 0, width, height);

  const { x, y, z } = model.dimensions;
  const yaw = camera.yaw, pitch = camera.pitch;
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch), sinP = Math.sin(pitch);
  const distance = 3.6 / camera.zoom;
  const projectRaw = (px, py, pz) => {
    const rx = px * cosY - py * sinY;
    const ry = px * sinY + py * cosY;
    const rz = pz;
    const vy = ry * cosP - rz * sinP;
    const vz = ry * sinP + rz * cosP;
    const perspective = distance / Math.max(0.45, distance - vz);
    return { x: rx * perspective, y: vy * perspective };
  };
  const rawCorners = [
    [0,0,0],[x,0,0],[x,y,0],[0,y,0],
    [0,0,z],[x,0,z],[x,y,z],[0,y,z]
  ].map((p) => projectRaw(...p));
  const minX = Math.min(...rawCorners.map((p) => p.x));
  const maxX = Math.max(...rawCorners.map((p) => p.x));
  const minY = Math.min(...rawCorners.map((p) => p.y));
  const maxY = Math.max(...rawCorners.map((p) => p.y));
  const rangeX = Math.max(0.01, maxX - minX);
  const rangeY = Math.max(0.01, maxY - minY);
  const marginX = Math.min(42, width * 0.12);
  const marginY = Math.min(68, height * 0.18);
  const fitScale = Math.min((width - marginX * 2) / rangeX, (height - marginY * 2) / rangeY) * 0.92 * camera.zoom;
  const project = (px, py, pz) => {
    const raw = projectRaw(px, py, pz);
    return {
      x: width / 2 + (raw.x - (minX + maxX) / 2) * fitScale,
      y: height * 0.53 - (raw.y - (minY + maxY) / 2) * fitScale
    };
  };
  const corners = [
    [0,0,0],[x,0,0],[x,y,0],[0,y,0],
    [0,0,z],[x,0,z],[x,y,z],[0,y,z]
  ].map((p) => project(...p));
  const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#76d8ee";
  ctx.beginPath();
  for (const [a,b] of edges) {
    ctx.moveTo(corners[a].x, corners[a].y);
    ctx.lineTo(corners[b].x, corners[b].y);
  }
  ctx.stroke();

  const axes = [
    { key: "X", from: [0,0,0], to: [x,0,0], color: "#5bd6f2" },
    { key: "Y", from: [x,0,0], to: [x,y,0], color: "#8be0ae" },
    { key: "Z", from: [0,0,0], to: [0,0,z], color: "#ffc477" }
  ];
  ctx.font = "600 12px system-ui, sans-serif";
  ctx.textAlign = "center";
  for (const axis of axes) {
    const a = project(...axis.from), b = project(...axis.to);
    ctx.strokeStyle = axis.color;
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
    ctx.fillStyle = axis.color;
    const value = model.values[axis.key] + " " + model.unit;
    ctx.fillText(axis.key + " · " + value, (a.x+b.x)/2, (a.y+b.y)/2 - 9);
  }
  ctx.fillStyle = "#eff7ff";
  ctx.textAlign = "left";
  ctx.font = "700 14px system-ui, sans-serif";
  ctx.fillText(model.label, 16, 24);
  ctx.fillStyle = "#9bb5c9";
  ctx.font = "11px system-ui, sans-serif";
  ctx.fillText(model.configuration + " · " + model.unit, 16, 43);
  ctx.fillText("Drag to orbit · scroll/pinch to zoom", 16, height - 16);
  return true;
}

export function mountCncWorkspaceViewer(root, catalog, options = {}) {
  if (!root || typeof root.replaceChildren !== "function") throw new TypeError("A DOM container is required.");
  const machines = buildCncWorkspaceMachines(catalog);
  const language = options.language === "sr" ? "sr" : "en";
  const labels = language === "sr"
    ? { machine: "CNC mašina", zoom: "Uvećanje", reset: "Početni pogled", empty: "Nema mašina sa potpunim X/Y/Z hodovima u istoj jedinici.", note: "3D žičani prikaz omotača hodova, izveden isključivo iz navedenih X/Y/Z vrednosti. Prevucite za rotaciju; koristite točkić ili kontrolu za uvećanje.", provenance: "Poreklo podataka", fallback: "3D prikaz nije dostupan u ovom pregledaču; prikazan je SVG rezervni prikaz." }
    : { machine: "CNC machine", zoom: "Zoom", reset: "Reset view", empty: "No machines have complete X/Y/Z travel values in one unit.", note: "3D wireframe of the travel envelope, derived only from explicit X/Y/Z values. Drag to orbit; use the wheel or zoom control to zoom.", provenance: "Data provenance", fallback: "3D rendering is unavailable in this browser; the SVG fallback is shown." };
  const make = (tag, attrs = {}, text = "") => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    if (text) node.textContent = text;
    return node;
  };
  const shell = make("section", { class: "cnc-workspace-viewer", "aria-label": "Interactive CNC workspace viewer" });
  if (!machines.length) {
    shell.append(make("p", { class: "workspace-empty" }, labels.empty));
    root.replaceChildren(shell);
    return () => root.replaceChildren();
  }
  const controls = make("div", { class: "workspace-controls" });
  const machineLabel = make("label", {}, labels.machine);
  const select = make("select", { "aria-label": labels.machine });
  machines.forEach((machine) => select.append(make("option", { value: machine.id },
    machine.manufacturer + " · " + machine.model + " · " + machine.configuration)));
  machineLabel.append(select);
  const zoomLabel = make("label", {}, labels.zoom);
  const zoom = make("input", { type: "range", min: "0.65", max: "2.2", value: "1", step: "0.05", "aria-label": labels.zoom });
  zoomLabel.append(zoom);
  const reset = make("button", { type: "button", class: "workspace-reset" }, labels.reset);
  controls.append(machineLabel, zoomLabel, reset);
  const stage = make("div", { class: "workspace-stage workspace-stage-3d" });
  const canvas = make("canvas", { class: "workspace-canvas", role: "img", "aria-label": "Interactive 3D wireframe CNC workspace envelope" });
  const fallback = make("div", { class: "workspace-fallback", hidden: "hidden" });
  stage.append(canvas, fallback);
  const note = make("p", { class: "workspace-note" }, labels.note);
  const provenance = make("details", { class: "workspace-provenance" });
  provenance.append(make("summary", {}, labels.provenance));
  const provenanceBody = make("ul");
  provenance.append(provenanceBody);
  shell.append(controls, stage, note, provenance);
  root.replaceChildren(shell);

  const camera = { yaw: -0.65, pitch: 0.48, zoom: 1 };
  let activeMachine = machines[0];
  let dragging = false, lastX = 0, lastY = 0;
  const render = () => {
    activeMachine = machines.find((item) => item.id === select.value) ?? machines[0];
    const model = buildCncWorkspace3DGeometry(activeMachine);
    canvas.setAttribute("aria-label", "3D travel envelope for " + model.label + ". X " + model.values.X + ", Y " + model.values.Y + ", Z " + model.values.Z + " " + model.unit + ". Values are source-linked and unverified.");
    const ok = drawWorkspace3D(canvas, model, camera);
    fallback.replaceChildren();
    if (!ok) {
      fallback.removeAttribute("hidden");
      fallback.innerHTML = buildCncWorkspaceSvg(activeMachine);
      note.textContent = labels.fallback + " " + labels.note;
    } else {
      fallback.setAttribute("hidden", "hidden");
      note.textContent = labels.note;
    }
    provenanceBody.replaceChildren(...model.provenance.map((item) =>
      make("li", {}, item.axis + ": " + item.sourceId + " · " + item.verificationStatus + (item.qualifier ? " · " + item.qualifier : ""))));
  };
  const onPointerDown = (event) => {
    dragging = true; lastX = event.clientX; lastY = event.clientY;
    canvas.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event) => {
    if (!dragging) return;
    camera.yaw += (event.clientX - lastX) * 0.008;
    camera.pitch = Math.max(-1.25, Math.min(1.25, camera.pitch + (event.clientY - lastY) * 0.008));
    lastX = event.clientX; lastY = event.clientY; render();
  };
  const onPointerUp = () => { dragging = false; };
  const onWheel = (event) => {
    event.preventDefault();
    camera.zoom = Math.max(0.65, Math.min(2.2, camera.zoom * (event.deltaY < 0 ? 1.08 : 0.92)));
    zoom.value = String(camera.zoom); render();
  };
  const onResize = () => render();
  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  select.addEventListener("change", render);
  zoom.addEventListener("input", () => { camera.zoom = Number(zoom.value); render(); });
  reset.addEventListener("click", () => { camera.yaw = -0.65; camera.pitch = 0.48; camera.zoom = 1; zoom.value = "1"; render(); });
  window.addEventListener("resize", onResize);
  render();
  return () => {
    window.removeEventListener("resize", onResize);
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerUp);
    canvas.removeEventListener("wheel", onWheel);
    root.replaceChildren();
  };
}
