import { buildTechnicalDiagramSvg } from "./technical-diagram-svg.mjs";
import { buildProcessWorkflowSvg } from "./process-workflow-svg.mjs";
import { buildTechnicalInfographicSvg, buildTechnicalReportPdf } from "./technical-report-artifacts.mjs";
import { buildKinematicChainSvg } from "./kinematic-readiness.mjs";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}
function renderSpecification({ data }) {
  const rows = (Array.isArray(data.specifications) ? data.specifications : []).map(spec => {
    const value = typeof spec.value === "number" || typeof spec.value === "string" ? spec.value : "Not available";
    const unit = typeof spec.unit === "string" ? spec.unit : "";
    const status = spec.provenance?.verificationStatus ?? "verification_status_unavailable";
    const sourceId = spec.sourceId ?? spec.provenance?.sourceId ?? "source_unspecified";
    return "<tr><th scope=\"row\">" + escapeHtml(spec.name ?? "Unnamed claim") + "</th><td>" +
      escapeHtml(value) + " " + escapeHtml(unit) + "</td><td>" + escapeHtml(status) +
      "</td><td>" + escapeHtml(sourceId) + "</td></tr>";
  }).join("");
  return {
    contentType: "text/html",
    content: "<section class=\"roboscopia-technical-specification\"><h2>" +
      escapeHtml(data.model ?? data.title ?? "Technical specifications") +
      "</h2><p>Configuration: " + escapeHtml(data.configurationId ?? "unspecified") +
      "</p><table><thead><tr><th>Specification</th><th>Value</th><th>Verification</th><th>Source</th></tr></thead><tbody>" +
      rows + "</tbody></table></section>",
  };
}
function renderGraph(graph, fallbackTitle) {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    throw new TypeError("A documented graph is required for this presentation.");
  }
  return { contentType: "image/svg+xml", content: buildTechnicalDiagramSvg({ ...graph, title: graph.title ?? fallbackTitle }) };
}
export function createRoboscopiaVisualRenderers() {
  return Object.freeze({
    "technical-specification": renderSpecification,
    "technical-specification-pdf": ({ data }) => buildTechnicalReportPdf({ data }),
    "technical-infographic-svg": ({ data }) => buildTechnicalInfographicSvg({ data }),
    "system-architecture": ({ data }) => renderGraph(data.systemGraph, "System architecture"),
    "connectivity-and-signal-flow": ({ data }) => renderGraph(data.signalGraph, "Connectivity and signal flow"),
    "kinematic-structure": ({ data }) => ({
      contentType: "image/svg+xml",
      content: buildKinematicChainSvg(data.kinematicModel ?? {}),
    }),
    "process-workflow": ({ data }) => {
      if (!data.workflow) throw new TypeError("A documented process workflow is required.");
      return { contentType: "image/svg+xml", content: buildProcessWorkflowSvg(data.workflow) };
    },
  });
}
