import { createHash } from "node:crypto";

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const present = value => typeof value === "string" ? value.trim().length > 0 : value !== null && value !== undefined;

function validateJoint(joint, index) {
  if (!isObject(joint)) return { ok: false, reason: `JOINT_${index + 1}_INVALID` };
  if (!present(joint.id) || !present(joint.type) || !present(joint.coordinateFrame)) {
    return { ok: false, reason: `JOINT_${index + 1}_IDENTITY_OR_FRAME_MISSING` };
  }
  if (!present(joint.sourceId) || !present(joint.evidenceRef)) {
    return { ok: false, reason: `JOINT_${index + 1}_PROVENANCE_MISSING` };
  }
  if (joint.verificationStatus !== "verified") {
    return { ok: false, reason: `JOINT_${index + 1}_NOT_VERIFIED` };
  }
  return { ok: true };
}

export function evaluateDigitalTwinReadiness(data = {}) {
  const blockers = [];
  if (!isObject(data)) return { ready: false, status: "blocked", blockers: ["INVALID_INPUT"] };
  const configurationId = data.configurationId;
  if (!present(configurationId)) blockers.push("CONFIGURATION_ID_MISSING");

  const geometry = data.validatedGeometry;
  if (!isObject(geometry)) {
    blockers.push("VALIDATED_GEOMETRY_MISSING");
  } else {
    if (geometry.validationStatus !== "validated") blockers.push("GEOMETRY_NOT_VALIDATED");
    const validGeometryHash = present(geometry.sha256) && /^[a-f0-9]{64}$/i.test(geometry.sha256);
    if (!validGeometryHash) blockers.push("GEOMETRY_SHA256_INVALID");
    const geometryBytes = geometry.bytes;
    if (!(geometryBytes instanceof Uint8Array) || geometryBytes.byteLength === 0) {
      blockers.push("GEOMETRY_BYTES_MISSING_OR_INVALID");
    } else if (validGeometryHash) {
      const actualSha256 = createHash("sha256").update(geometryBytes).digest("hex");
      if (actualSha256 !== geometry.sha256.toLowerCase()) blockers.push("GEOMETRY_SHA256_MISMATCH");
    }
    if (!present(geometry.sourceId) || !present(geometry.evidenceRef)) blockers.push("GEOMETRY_PROVENANCE_MISSING");
    const rights = geometry.rights ?? {};
    if (rights.permissions?.PUBLIC_DISPLAY !== true || !present(rights.decisionRef)) {
      blockers.push("GEOMETRY_PUBLIC_DISPLAY_RIGHTS_NOT_CONFIRMED");
    }
  }

  const model = data.kinematicModel;
  if (!isObject(model)) {
    blockers.push("KINEMATIC_MODEL_MISSING");
  } else {
    if (model.validationStatus !== "validated" || !present(model.modelVersion) || !present(model.evidenceRef)) {
      blockers.push("KINEMATIC_MODEL_NOT_VALIDATED_OR_VERSIONED");
    }
    if (!present(configurationId) || model.configurationId !== configurationId) {
      blockers.push("KINEMATIC_CONFIGURATION_MISMATCH");
    }
    if (!Number.isInteger(model.axisCount) || model.axisCount < 1) blockers.push("KINEMATIC_AXIS_COUNT_INVALID");
    if (!Array.isArray(model.joints) || model.joints.length !== model.axisCount) {
      blockers.push("KINEMATIC_JOINT_COUNT_MISMATCH");
    } else {
      model.joints.forEach((joint, index) => {
        const result = validateJoint(joint, index);
        if (!result.ok) blockers.push(result.reason);
      });
    }
  }

  const assumptions = data.simulationAssumptions;
  if (!Array.isArray(assumptions) || assumptions.length === 0) {
    blockers.push("SIMULATION_ASSUMPTIONS_MISSING");
  } else {
    assumptions.forEach((item, index) => {
      if (!isObject(item) || !present(item.id) || !present(item.description) || !present(item.impact)) {
        blockers.push(`SIMULATION_ASSUMPTION_${index + 1}_INCOMPLETE`);
      }
    });
  }

  return {
    ready: blockers.length === 0,
    status: blockers.length === 0 ? "ready_for_review" : "blocked",
    blockers,
    configurationId: present(configurationId) ? configurationId : null,
    modelVersion: present(model?.modelVersion) ? model.modelVersion : null,
    axisCount: Number.isInteger(model?.axisCount) ? model.axisCount : null,
    publicationAllowed: false,
    note: "Readiness validation is not publication approval, safety validation, or proof of physical fidelity.",
  };
}

function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
  })[char]);
}

export function buildKinematicChainSvg({ title = "Kinematic chain", configurationId, axisCount, joints } = {}) {
  if (!present(configurationId) || !Number.isInteger(axisCount) || axisCount < 1 ||
      !Array.isArray(joints) || joints.length !== axisCount) {
    throw new TypeError("CONFIGURATION_BOUND_KINEMATIC_JOINTS_REQUIRED");
  }
  joints.forEach((joint, index) => {
    const result = validateJoint(joint, index);
    if (!result.ok) throw new TypeError(result.reason);
  });
  const width = Math.max(640, 160 + joints.length * 150);
  const height = 260;
  const startX = 70;
  const step = (width - 140) / Math.max(1, joints.length - 1);
  const y = 118;
  const nodes = joints.map((joint, index) => {
    const x = startX + index * step;
    const label = escapeXml(joint.id);
    const type = escapeXml(joint.type);
    const frame = escapeXml(joint.coordinateFrame);
    const source = escapeXml(joint.sourceId);
    return `<g><circle cx="${x}" cy="${y}" r="22" fill="#173b5b" stroke="#78c8ef" stroke-width="2"/><text x="${x}" y="${y + 5}" text-anchor="middle" fill="#ffffff" font-size="12">J${index + 1}</text><text x="${x}" y="165" text-anchor="middle" fill="#e8f2fa" font-size="13">${label}</text><text x="${x}" y="185" text-anchor="middle" fill="#b7c9d8" font-size="11">${type}</text><text x="${x}" y="205" text-anchor="middle" fill="#b7c9d8" font-size="10">Frame: ${frame}</text><text x="${x}" y="224" text-anchor="middle" fill="#9eb4c5" font-size="9">Source: ${source}</text></g>`;
  }).join("");
  const links = joints.slice(1).map((_, index) => {
    const x1 = startX + index * step + 22;
    const x2 = startX + (index + 1) * step - 22;
    return `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#78c8ef" stroke-width="4"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="kin-title kin-desc" viewBox="0 0 ${width} ${height}"><title id="kin-title">${escapeXml(title)}</title><desc id="kin-desc">Schematic chain of ${axisCount} documented joints for configuration ${escapeXml(configurationId)}. Spacing is diagrammatic and does not represent physical dimensions or motion limits.</desc><rect width="100%" height="100%" rx="14" fill="#0b1724"/><text x="28" y="34" fill="#ffffff" font-size="18" font-weight="600">${escapeXml(title)}</text><text x="28" y="56" fill="#b7c9d8" font-size="12">Configuration: ${escapeXml(configurationId)} · ${axisCount} documented joints</text><text x="28" y="78" fill="#f0c879" font-size="11">SCHEMATIC — NOT TO SCALE · NOT A DIGITAL TWIN</text><rect x="28" y="94" width="28" height="48" rx="4" fill="#28445c" stroke="#78c8ef"/>${links}${nodes}</svg>`;
}
