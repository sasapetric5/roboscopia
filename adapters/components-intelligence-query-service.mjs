/**
 * Read-only bridge from validated Components records into Intelligence comparisons.
 * Components remain a separate module; model identity and source identity stay canonical.
 * No source acquisition, rights grant, catalog mutation, approval, or publication.
 */
import { auditComponentsIntelligenceIntegration } from "../scripts/components-intelligence-integration-audit.mjs";
import { createCanonicalIntelligenceReadService } from "./canonical-intelligence-read-service.mjs";
import { createComparisonCompatibilityAgent } from "../agents/comparison-compatibility-agent.mjs";

const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
const policy = Object.freeze({
  externalNetwork: false,
  sourceAcquisition: false,
  catalogMutation: false,
  rightsGrant: false,
  automaticApproval: false,
  compatibilityDecision: false,
  ranking: false,
  publication: false
});
const blocked = (code, details = {}) => ({ ok: false, code, ...details, policy });

/**
 * componentManifest is supplied explicitly by the caller. No demo/sample manifest
 * or filesystem path is assumed. Configuration-scoped records are returned only
 * for the exact configuration requested by the caller.
 */
export function createComponentsIntelligenceQueryService({
  robotDatabase, cncDatabase, componentManifest
} = {}) {
  if (!plain(componentManifest) || !Array.isArray(componentManifest.components))
    return blocked("COMPONENT_MANIFEST_REQUIRED");

  const audit = auditComponentsIntelligenceIntegration({ robotDatabase, cncDatabase, componentManifest });
  if (audit.status !== "passed" || audit.counts.error > 0)
    return blocked("COMPONENT_INTEGRATION_BLOCKED", { audit });

  const intelligence = createCanonicalIntelligenceReadService({ robotDatabase, cncDatabase });
  if (!intelligence.ok) return blocked("INTELLIGENCE_CATALOG_BLOCKED", { cause: intelligence.code });

  const sourceRecords = Array.isArray(robotDatabase?.sources) ? robotDatabase.sources : [];
  const sourcesById = new Map(sourceRecords.map(source => [source.id, source]));
  const componentsByModel = new Map();
  for (const component of componentManifest.components) {
    const key = component.modelRef.modelId;
    if (!componentsByModel.has(key)) componentsByModel.set(key, []);
    componentsByModel.get(key).push(component);
  }

  const comparisonAgent = createComparisonCompatibilityAgent({
    getModel: intelligence.getModel,
    getClaims: intelligence.getClaims
  });

  function getApplicableComponents(modelId, configurationId) {
    const model = intelligence.getModel(modelId);
    if (!model) return blocked("MODEL_NOT_REGISTERED", { modelId });
    if (configurationId !== undefined) {
      const canonicalRecord = model.domain === "robot"
        ? robotDatabase.records.find(record => record.id === modelId)
        : cncDatabase.records.find(record => record.id === modelId);
      const configurations = Array.isArray(canonicalRecord?.configurations)
        ? canonicalRecord.configurations : [];
      const matches = configurations.filter(configuration => configuration?.id === configurationId);
      if (typeof configurationId !== "string" || matches.length !== 1)
        return blocked("UNKNOWN_OR_AMBIGUOUS_CONFIGURATION", { modelId, configurationId });
    }
    const records = componentsByModel.get(modelId) ?? [];
    const selected = records.filter(component => {
      if (component.applicability.scope === "model") return true;
      return typeof configurationId === "string" &&
        configurationId === component.applicability.configurationId;
    });
    return {
      ok: true,
      model: { id: model.id, domain: model.domain },
      components: selected.map(component => ({
        componentId: component.componentId,
        modelRef: { ...component.modelRef },
        applicability: { ...component.applicability },
        // Preserve the component record's own status if supplied; never infer verified.
        verificationStatus: component.verificationStatus ??
          component.provenance?.verificationStatus ?? "source_linked_unverified",
        sourceIds: [...component.sourceIds],
        sources: component.sourceIds.map(sourceId => {
          const source = sourcesById.get(sourceId);
          return {
            ...source,
            // Source rights/review fields are passed through as metadata, not interpreted as permission.
            rights: plain(source.rights) ? { ...source.rights } : source.rights ?? null
          };
        }),
        record: structuredClone(component)
      }))
    };
  }

  return Object.freeze({
    ok: true,
    audit,
    policy,
    getApplicableComponents,
    async compare({ modelIds, configurationIds = {} } = {}) {
      if (!Array.isArray(modelIds) || modelIds.length < 2)
        return blocked("INVALID_MODEL_IDS");
      if (!plain(configurationIds))
        return blocked("INVALID_CONFIGURATION_SELECTION");
      for (const modelId of modelIds) {
        const model = intelligence.getModel(modelId);
        if (!model) return blocked("MODEL_NOT_REGISTERED", { modelId });
        const configurationId = configurationIds[modelId];
        if (configurationId !== undefined) {
          const configurations = model.domain === "robot"
            ? robotDatabase.records.find(record => record.id === modelId)?.configurations
            : cncDatabase.records.find(record => record.id === modelId)?.configurations;
          if (!Array.isArray(configurations) ||
              configurations.filter(configuration => configuration?.id === configurationId).length !== 1)
            return blocked("UNKNOWN_OR_AMBIGUOUS_CONFIGURATION", { modelId, configurationId });
        }
      }
      const comparison = await comparisonAgent.run({ modelIds });
      if (!comparison.ok) return { ...comparison, policy };
      const modelComponents = {};
      const claimEvidence = {};
      for (const modelId of modelIds) {
        const components = getApplicableComponents(modelId, configurationIds[modelId]);
        if (!components.ok) return components;
        modelComponents[modelId] = components.components;
        // Keep original claim-level source and verification metadata beside the comparison,
        // because the comparison agent intentionally emits a reduced comparison view.
        claimEvidence[modelId] = intelligence.getClaims(modelId).map(claim => ({ ...claim }));
      }
      return {
        ok: true,
        agentId: "components_intelligence_bridge",
        comparison,
        modelComponents,
        claimEvidence,
        reviewRequired: true,
        policy,
        limitations: [
          "A component reference does not establish compatibility.",
          "Source linkage does not grant access, processing, storage, display, or redistribution rights.",
          "Configuration-scoped components are omitted unless the exact configuration is selected.",
          "Unverified claim and component statuses remain unverified.",
          "The comparison agent does not rank models or decide compatibility."
        ]
      };
    }
  });
}
