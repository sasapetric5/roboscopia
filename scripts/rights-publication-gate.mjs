import { evaluateRightsDecision } from "./rights-decision-engine.mjs";

const ASSET_OPERATIONS = Object.freeze({ external_link: "LINK_ONLY", document_copy: "REDISTRIBUTE", image_display: "PUBLIC_DISPLAY", video_display: "PUBLIC_DISPLAY" });
function blocked(code, detail) { return { status: "BLOCKED", publishEligible: false, reasonCodes: [code], detail, catalogMutationAllowed: false, publicationActionPerformed: false }; }

/** A canonical link does not copy a source file; hosted assets require explicit asset-scoped permission. */
export function evaluateRightsPublicationGate({ source, document, factualDecision, assets = [], now = new Date().toISOString() } = {}) {
  if (!source || !document || !factualDecision) return blocked("REQUIRED_INPUT_MISSING", "Source, document and factual verification decision are required.");
  if (document.sourceId !== source.id) return blocked("SOURCE_DOCUMENT_ID_MISMATCH", "The document must reference the exact canonical source record.");
  if (source.reviewStatus !== "verified" || !["manufacturer_primary", "independent_primary"].includes(source.authorityTier)) return blocked("SOURCE_NOT_VERIFIED_PRIMARY", "Only a reviewed primary source may support automatic factual publication.");
  if (factualDecision.status !== "AUTO_VERIFIED" || factualDecision.automaticVerification !== true) return blocked("FACTS_NOT_AUTO_VERIFIED", "Factual verification must pass independently before publication.");
  if (!Array.isArray(assets)) return blocked("ASSET_LIST_INVALID", "Assets must be an array.");
  if (assets.length === 0) return { ...blocked("NO_ASSETS_TO_AUTHORIZE", "No source asset was supplied for a reuse decision."), status: "NO_ASSETS" };
  const decisions = [];
  for (const asset of assets) {
    if (!asset || typeof asset !== "object" || !ASSET_OPERATIONS[asset.mode]) { decisions.push({ assetId: asset?.assetId ?? null, status: "BLOCKED", reasonCodes: ["ASSET_MODE_UNSUPPORTED"] }); continue; }
    if (asset.mode === "external_link") {
      let valid = false;
      try { const url = new URL(asset.url); valid = url.protocol === "https:" && url.href === document.url; } catch { valid = false; }
      decisions.push(valid ? { assetId: asset.assetId ?? null, mode: asset.mode, status: "APPROVED", operation: "LINK_ONLY", reasonCodes: [], copied: false } : { assetId: asset.assetId ?? null, mode: asset.mode, status: "BLOCKED", operation: "LINK_ONLY", reasonCodes: ["CANONICAL_EXTERNAL_URL_MISMATCH"], copied: false });
      continue;
    }
    if (typeof asset.assetId !== "string" || !asset.assetId.trim()) { decisions.push({ status: "BLOCKED", mode: asset.mode, reasonCodes: ["ASSET_ID_REQUIRED"] }); continue; }
    const assetDocument = { ...document, id: asset.documentId ?? document.id, assetId: asset.assetId, rightsEvidence: asset.rightsEvidence };
    const operation = ASSET_OPERATIONS[asset.mode];
    const decision = evaluateRightsDecision({ source, document: assetDocument, operation, context: asset.context ?? {}, now });
    decisions.push({ assetId: asset.assetId ?? null, mode: asset.mode, ...decision, copied: true });
  }
  const conditional = decisions.filter((decision) => decision.status === "RESTRICTED");
  // Conditional grants are not auto-publishable: the caller must resolve and
  // preserve their obligations in a separate, auditable rights workflow.
  const denied = decisions.filter((decision) => decision.status !== "APPROVED");
  const eligible = denied.length === 0;
  return { engineVersion: "1.0.0", status: eligible ? (conditional.length ? "APPROVED_WITH_CONDITIONS" : "APPROVED") : "BLOCKED", publishEligible: eligible, reasonCodes: denied.flatMap((decision) => decision.status === "RESTRICTED" ? ["RIGHTS_CONDITIONS_REQUIRE_EXPLICIT_CLEARANCE"] : (decision.reasonCodes ?? [])), assets: decisions, counts: { assets: decisions.length, approved: decisions.filter((item) => item.status === "APPROVED").length, conditional: conditional.length, blocked: denied.length }, factualDecisionUsed: factualDecision.status, sourceId: source.id, documentId: document.id, publicationActionPerformed: false, catalogMutationAllowed: false };
}
