/**
 * Illustrative axis-travel preview. This is not a CNC controller, G-code
 * interpreter, kinematic model, machine toolpath or collision simulator.
 */
export function buildCncMotionPreview(machine, progress = 0) {
  if (!machine || !Array.isArray(machine.axes) || machine.axes.length !== 3 ||
      !["X", "Y", "Z"].every((key) => machine.axes.some((axis) => axis.axis === key))) {
    throw new TypeError("Motion preview requires explicit X, Y and Z travel claims.");
  }
  const unit = String(machine.unit ?? "");
  if (!unit || machine.axes.some((axis) => axis.unit !== unit ||
      !Number.isFinite(axis.value) || axis.value <= 0)) {
    throw new TypeError("Motion preview requires positive finite axis values in one unit.");
  }
  if (!Number.isFinite(progress)) throw new TypeError("Motion progress must be finite.");
  const p = Math.max(0, Math.min(1, progress));
  const values = Object.fromEntries(machine.axes.map((axis) => [axis.axis, axis.value]));
  const positions = { X: 0, Y: 0, Z: 0 };
  const phase = p === 1 ? 2 : Math.min(2, Math.floor(p * 3));
  const local = p === 1 ? 1 : p * 3 - phase;
  if (phase === 0) positions.X = local * values.X;
  if (phase === 1) { positions.X = values.X; positions.Y = local * values.Y; }
  if (phase === 2) { positions.X = values.X; positions.Y = values.Y; positions.Z = local * values.Z; }
  return {
    progress: p, phase: ["X", "Y", "Z"][phase],
    positions, limits: values, unit,
    provenance: machine.provenance.map((item) => ({ ...item }))
  };
}

export function mountCncMotionPreview(root, machines, options = {}) {
  if (!root || typeof root.replaceChildren !== "function") throw new TypeError("A DOM container is required.");
  const eligible = Array.isArray(machines) ? machines : [];
  const language = options.language === "sr" ? "sr" : "en";
  const sr = language === "sr";
  const labels = sr
    ? { title: "Ilustrativni pregled kretanja osa", machine: "CNC mašina", play: "Pokreni", pause: "Pauziraj", reset: "Vrati na početak", progress: "Tok simulacije", note: "Samo ilustracija pomeranja kroz deklarisane hodove osa. Nije upravljanje mašinom, G-kod, putanja alata ni provera sudara.", reduced: "Režim smanjenog kretanja je uključen; koristite klizač za ručni pregled.", empty: "Nema mašina sa potpunim X/Y/Z hodovima." }
    : { title: "Illustrative axis-motion preview", machine: "CNC machine", play: "Play", pause: "Pause", reset: "Reset", progress: "Preview progress", note: "Illustrative movement through declared axis travel only. Not machine control, G-code, a toolpath or collision checking.", reduced: "Reduced-motion preference is active; use the slider for manual inspection.", empty: "No machines have complete X/Y/Z travel values." };
  const make = (tag, attrs = {}, value = "") => {
    const node = document.createElement(tag);
    for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, String(val));
    if (value) node.textContent = value;
    return node;
  };
  const section = make("section", { class: "cnc-motion-preview", "aria-label": labels.title });
  section.append(make("h2", {}, labels.title));
  if (!eligible.length) {
    section.append(make("p", {}, labels.empty));
    root.replaceChildren(section);
    return () => root.replaceChildren();
  }
  const machineLabel = make("label", {}, labels.machine);
  const select = make("select", { "aria-label": labels.machine });
  eligible.forEach((machine) => select.append(make("option", { value: machine.id },
    machine.manufacturer + " · " + machine.model)));
  machineLabel.append(select);
  const canvas = make("canvas", { width: "760", height: "300", role: "img", "aria-label": labels.title });
  canvas.style.cssText = "display:block;width:100%;height:auto;background:#081827;border:1px solid #29445c;border-radius:8px";
  const sliderLabel = make("label", {}, labels.progress);
  const slider = make("input", { type: "range", min: "0", max: "1000", value: "0", step: "1", "aria-label": labels.progress });
  sliderLabel.append(slider);
  const play = make("button", { type: "button" }, labels.play);
  const reset = make("button", { type: "button" }, labels.reset);
  const readout = make("p", { "aria-live": "polite" });
  const note = make("p", { class: "workspace-note" }, labels.note);
  const controls = make("div", { class: "motion-controls" });
  controls.append(machineLabel, sliderLabel, play, reset);
  section.append(controls, canvas, readout, note);
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    play.disabled = true;
    play.title = labels.reduced;
    note.textContent += " " + labels.reduced;
  }
  root.replaceChildren(section);
  const ctx = canvas.getContext("2d");
  let progress = 0, frame = 0, startedAt = 0, startProgress = 0, active = eligible[0];
  const render = () => {
    active = eligible.find((machine) => machine.id === select.value) ?? eligible[0];
    const model = buildCncMotionPreview(active, progress);
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#081827"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      const origin = { x: 115, y: 235 };
      const scale = 170 / Math.max(...Object.values(model.limits));
      const ends = {
        X: { x: origin.x + model.positions.X * scale, y: origin.y },
        Y: { x: origin.x, y: origin.y - model.positions.Y * scale },
        Z: { x: origin.x + model.positions.Z * scale * .65, y: origin.y - model.positions.Z * scale * .65 }
      };
      const colors = { X: "#72c9e8", Y: "#80dfce", Z: "#e9c98c" };
      for (const key of ["X", "Y", "Z"]) {
        ctx.strokeStyle = colors[key]; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(origin.x, origin.y); ctx.lineTo(ends[key].x, ends[key].y); ctx.stroke();
        ctx.fillStyle = colors[key]; ctx.font = "bold 15px system-ui";
        ctx.fillText(key + " " + model.positions[key].toFixed(1) + " / " + model.limits[key] + " " + model.unit,
          310, 76 + ["X","Y","Z"].indexOf(key) * 42);
      }
      ctx.fillStyle = "#eff7ff"; ctx.font = "bold 16px system-ui";
      ctx.fillText(active.manufacturer + " · " + active.model, 22, 28);
      ctx.fillStyle = "#9bb5c9"; ctx.font = "12px system-ui";
      ctx.fillText("Illustrative axis travel · " + model.phase + " phase", 22, 49);
    }
    slider.value = String(Math.round(progress * 1000));
    readout.textContent = ["X","Y","Z"].map((key) =>
      key + ": " + model.positions[key].toFixed(1) + " / " + model.limits[key] + " " + model.unit).join(" · ");
  };
  const stop = () => { if (frame) cancelAnimationFrame(frame); frame = 0; play.textContent = labels.play; };
  const tick = (now) => {
    if (!startedAt) startedAt = now;
    progress = Math.min(1, startProgress + (now - startedAt) / 9000);
    render();
    if (progress >= 1) { stop(); return; }
    frame = requestAnimationFrame(tick);
  };
  play.addEventListener("click", () => {
    if (frame) { stop(); return; }
    if (progress >= 1) progress = 0;
    startProgress = progress; startedAt = 0; play.textContent = labels.pause;
    frame = requestAnimationFrame(tick);
  });
  reset.addEventListener("click", () => { stop(); progress = 0; render(); });
  slider.addEventListener("input", () => { stop(); progress = Number(slider.value) / 1000; render(); });
  select.addEventListener("change", () => { stop(); progress = 0; render(); });
  render();
  return () => { stop(); root.replaceChildren(); };
}
