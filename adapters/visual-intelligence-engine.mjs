const CHANNELS = Object.freeze(["text", "images", "video", "pdf", "infographics"]);
const OBJECT_TYPES = new Set(["robot", "cnc-machine", "component", "tooling", "accessory", "system", "process"]);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const present = value => {
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return isObject(value) && Object.keys(value).length > 0;
};
const get = (root, path) => path.split(".").reduce((value, key) => value?.[key], root);
const hasSource = data => present(data.sourceId) || present(data.sourceReferences) ||
  (Array.isArray(data.sources) && data.sources.length > 0) ||
  (Array.isArray(data.specifications) && data.specifications.some(x => present(x?.sourceId) || present(x?.provenance?.sourceId)));
const hasConfiguration = data => present(data.configurationId) ||
  (Array.isArray(data.specifications) && data.specifications.some(x => present(x?.provenance?.configurationId)));
const hasUnits = data => present(data.units) ||
  (Array.isArray(data.specifications) && data.specifications.some(x => present(x?.unit)));
const REQUIREMENT_ALIASES = Object.freeze({
  sourceId: hasSource,
  configurationId: hasConfiguration,
  specifications: data => Array.isArray(data.specifications) && data.specifications.length > 0,
  units: hasUnits,
  normalizedMetrics: data => present(data.normalizedMetrics),
  measuredSeriesOrSamples: data => present(data.series) || present(data.samples),
  licensedCADOrOriginalVector: data => present(data.geometryAsset) || present(data.originalVector),
  manufacturerSafetyDocsOrStateData: data => present(data.safetyDocs) || present(data.states),
  axisNamesOrSpindleData: data => present(data.axes) || present(data.spindle),
  travelOrMagazineData: data => present(data.axisTravel) || present(data.toolMagazine),
  nodesOrSignals: data => present(data.nodes) || present(data.signals),
  linksOrInterfaces: data => present(data.links) || present(data.interfaces),
});
function requirementAvailable(key, data) {
  const alias = REQUIREMENT_ALIASES[key];
  return alias ? Boolean(alias(data)) : present(get(data, key));
}
function assetAllowed(asset) {
  if (!asset || !present(asset.sha256) || !present(asset.sourceId ?? asset.sourceReference)) return false;
  const permissions = asset.rights?.permissions ?? asset.permissions ?? {};
  const decisionRef = asset.rights?.decisionRef ?? asset.rightsDecisionRef;
  return permissions.PUBLIC_DISPLAY === true && present(decisionRef);
}
function sourceRefs(data) {
  const refs = new Set();
  for (const ref of Array.isArray(data.sourceReferences) ? data.sourceReferences : []) {
    if (typeof ref === "string" && ref.trim()) refs.add(ref.trim());
  }
  for (const spec of Array.isArray(data.specifications) ? data.specifications : []) {
    const ref = spec?.sourceId ?? spec?.provenance?.sourceId;
    if (typeof ref === "string" && ref.trim()) refs.add(ref.trim());
  }
  if (typeof data.sourceId === "string" && data.sourceId.trim()) refs.add(data.sourceId.trim());
  return [...refs].sort();
}
function verificationStates(data) {
  return (Array.isArray(data.specifications) ? data.specifications : [])
    .filter(spec => spec && typeof spec.name === "string")
    .map(spec => ({ claim: spec.name, status: spec.provenance?.verificationStatus ?? "verification_status_unavailable" }));
}
function units(data) {
  return [...new Set((Array.isArray(data.specifications) ? data.specifications : [])
    .map(spec => typeof spec?.unit === "string" ? spec.unit.trim() : "")
    .filter(Boolean))].sort();
}
function validateTypes(types) {
  if (!Array.isArray(types) || types.length !== 18) throw new TypeError("VISUAL_ENGINE_REQUIRES_18_PRESENTATION_TYPES");
  const ids = new Set();
  for (const type of types) {
    if (!isObject(type) || typeof type.id !== "string" || ids.has(type.id) ||
        !Array.isArray(type.objectTypes) || !Array.isArray(type.requiredData) || !Array.isArray(type.formatIds)) {
      throw new TypeError("INVALID_VISUAL_PRESENTATION_TYPE");
    }
    ids.add(type.id);
  }
}
function selectChannels(data) {
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const channelAssets = {
    images: assets.filter(asset => asset.kind === "image" || asset.type === "image"),
    video: assets.filter(asset => asset.kind === "video" || asset.type === "video"),
    pdf: assets.filter(asset => asset.kind === "pdf" || asset.type === "pdf" || asset.mimeType === "application/pdf"),
  };
  const textReady = present(data.description) || present(data.text) || (Array.isArray(data.specifications) && data.specifications.length > 0);
  const sourced = hasSource(data);
  const publicationRights = data.publicationRights ?? data.contentRights ?? {};
  const publicationPermissions = publicationRights.permissions ?? {};
  const publicationDecisionRef = publicationRights.decisionRef ?? data.publicationRightsDecisionRef;
  const recordPublicDisplayAllowed = publicationPermissions.PUBLIC_DISPLAY === true && present(publicationDecisionRef);
  return CHANNELS.map(id => {
    if (id === "text") {
      const ready = textReady && sourced;
      return { id, status: !ready ? "missing_data" : recordPublicDisplayAllowed ? "eligible" : "blocked_rights",
        reason: !ready ? "TEXT_AND_SOURCE_REQUIRED" : recordPublicDisplayAllowed ? null : "TEXT_PUBLIC_DISPLAY_RIGHTS_NOT_CONFIRMED" };
    }
    if (id === "infographics") {
      const ready = sourced && (textReady || present(data.metrics) || present(data.series));
      return { id, status: !ready ? "missing_data" : recordPublicDisplayAllowed ? "eligible" : "blocked_rights",
        reason: !ready ? "SOURCE_LINK_REQUIRED" : recordPublicDisplayAllowed ? null : "INFOGRAPHIC_DATA_PUBLIC_DISPLAY_RIGHTS_NOT_CONFIRMED" };
    }
    const candidates = channelAssets[id];
    const approved = candidates.filter(assetAllowed);
    return {
      id,
      status: approved.length ? "eligible" : candidates.length ? "blocked_rights" : "missing_asset",
      assetIds: approved.map(asset => asset.id).filter(Boolean),
      reason: approved.length ? null : candidates.length ? "PUBLIC_DISPLAY_RIGHTS_NOT_CONFIRMED" : "NO_ASSET_REGISTERED",
    };
  });
}
export function createVisualIntelligenceEngine({ presentationTypes, renderers = {} } = {}) {
  validateTypes(presentationTypes);
  if (!isObject(renderers)) throw new TypeError("VISUAL_RENDERERS_MUST_BE_AN_OBJECT");
  return Object.freeze({
    select({ objectType, data = {} } = {}) {
      if (!OBJECT_TYPES.has(objectType) || !isObject(data)) return { ok: false, code: "INVALID_VISUAL_SELECTION_INPUT" };
      const publicationRights = data.publicationRights ?? data.contentRights ?? {};
      const publicationDecisionRef = publicationRights.decisionRef ?? data.publicationRightsDecisionRef;
      const publicDisplayAllowed = publicationRights.permissions?.PUBLIC_DISPLAY === true && present(publicationDecisionRef);
      const presentations = presentationTypes.filter(type => type.objectTypes.includes(objectType)).map(type => {
        const missing = type.requiredData.filter(key => !requirementAvailable(key, data));
        const renderer = renderers[type.id] || type.formatIds.map(id => renderers[id]).find(fn => typeof fn === "function");
        const geometryRightsBlocked = type.id === "mechanical-assembly" &&
          present(data.geometryAsset) && !assetAllowed(data.geometryAsset);
        const publicationRightsBlocked = type.id === "technical-specification" && !publicDisplayAllowed;
        const status = missing.length ? "missing_data" : publicationRightsBlocked || geometryRightsBlocked ? "blocked_rights" :
          typeof renderer === "function" ? "renderer_available" : "contract_only";
        return { id: type.id, title: type.title, formatIds: [...type.formatIds], status, missingData: missing, selectionRule: type.selectionRule };
      });
      return {
        ok: true,
        objectType,
        objectId: typeof data.id === "string" ? data.id : null,
        configurationId: data.configurationId ?? null,
        presentations,
        channels: selectChannels(data),
        provenance: {
          sourceReferences: sourceRefs(data),
          claimVerificationStates: verificationStates(data),
          units: units(data),
          dataSnapshotHash: data.dataSnapshotHash ?? null,
          rightsDecisionRefs: [
            publicationDecisionRef,
            ...(Array.isArray(data.assets) ? data.assets : []).map(asset => asset?.rights?.decisionRef ?? asset?.rightsDecisionRef),
          ].filter(value => typeof value === "string" && value),
        },
      };
    },
    async render({ selection, presentationTypeId, formatId, data } = {}) {
      if (!selection?.ok || !isObject(data)) return { ok: false, code: "INVALID_VISUAL_RENDER_INPUT" };
      const candidate = selection.presentations.find(item => item.id === presentationTypeId);
      if (!candidate) return { ok: false, code: "PRESENTATION_NOT_SELECTED" };
      if (candidate.status !== "renderer_available") return { ok: false, code: candidate.status.toUpperCase(), missingData: candidate.missingData };
      const type = presentationTypes.find(item => item.id === presentationTypeId);
      if (formatId && !type.formatIds.includes(formatId)) return { ok: false, code: "FORMAT_NOT_SUPPORTED" };
      const renderer = formatId
        ? renderers[formatId] || (formatId === type.formatIds[0] ? renderers[presentationTypeId] : undefined)
        : renderers[presentationTypeId] || type.formatIds.map(id => renderers[id]).find(fn => typeof fn === "function");
      if (typeof renderer !== "function") return { ok: false, code: "FORMAT_RENDERER_UNAVAILABLE" };
      const rendered = await renderer({ data, objectId: selection.objectId, configurationId: selection.configurationId });
      return { ok: true, artifact: {
        schemaVersion: "1.0.0", objectId: selection.objectId, configurationId: selection.configurationId,
        presentationTypeId, formatId: formatId ?? type.formatIds.find(id => renderers[id] === renderer) ?? presentationTypeId,
        formatIds: [...type.formatIds], rendererVersion: "1.1.0",
        sourceReferences: selection.provenance.sourceReferences,
        claimVerificationStates: selection.provenance.claimVerificationStates,
        units: selection.provenance.units, dataSnapshotHash: selection.provenance.dataSnapshotHash,
        rightsDecisionRefs: selection.provenance.rightsDecisionRefs,
        contentType: rendered?.contentType ?? "application/octet-stream",
        content: rendered?.content ?? rendered,
        sha256: rendered?.sha256 ?? null,
        manifest: rendered?.manifest ?? null,
      }};
    },
  });
}
export const VISUAL_CONTENT_CHANNELS = CHANNELS;
