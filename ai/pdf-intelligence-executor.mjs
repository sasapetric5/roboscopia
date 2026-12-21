// Single-batch PDF intelligence execution through the gated provider transport.
// Provider output remains unverified candidate evidence; this module never publishes.
import { buildPdfIntelligenceProviderRequest, validatePdfIntelligenceClaims } from "./pdf-intelligence-adapter.mjs";
import { executeProviderRequest } from "./provider-transport.mjs";

export async function executePdfIntelligenceBatch({
  credentialId,
  modelId,
  batch,
  authorization,
  resolveSecret,
  fetchImpl = globalThis.fetch,
  timeoutMs,
  transport = executeProviderRequest
} = {}) {
  if (typeof transport !== "function") throw new Error("PDF_INTELLIGENCE_TRANSPORT_REQUIRED");
  const request = buildPdfIntelligenceProviderRequest({ credentialId, modelId, batch });
  const result = await transport({
    request,
    authorization: { ...authorization, taskFamilyApproved: authorization?.taskFamilyApproved === true },
    resolveSecret,
    fetchImpl,
    ...(Number.isInteger(timeoutMs) ? { timeoutMs } : {})
  });
  if (!result?.ok || typeof result.text !== "string") {
    return Object.freeze({
      status: "provider_request_blocked",
      credentialId,
      category: result?.category ?? "PROVIDER_RESPONSE_INVALID",
      retryable: result?.retryable === true,
      credentialMustPause: result?.credentialMustPause === true,
      documentId: batch.documentId,
      sourceId: batch.sourceId,
      documentSha256: batch.sha256,
      batchId: batch.batchId,
      candidates: [],
      factualVerification: false,
      catalogMutation: false,
      publication: false
    });
  }
  const validated = validatePdfIntelligenceClaims({ batch, responseText: result.text });
  return Object.freeze({
    status: validated.status,
    credentialId,
    providerFinishReason: result.finishReason ?? null,
    usage: result.usage ?? null,
    documentId: batch.documentId,
    sourceId: batch.sourceId,
    documentSha256: batch.sha256,
    batchId: batch.batchId,
    candidates: validated.candidates,
    candidateCount: validated.candidateCount,
    factualVerification: false,
    catalogMutation: false,
    publication: false
  });
}
