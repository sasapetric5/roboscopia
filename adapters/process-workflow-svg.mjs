import { buildTechnicalDiagramSvg } from "./technical-diagram-svg.mjs";

/**
 * Render a process workflow only from explicitly supplied steps and transitions.
 * Transition direction and labels are taken from input; no process logic is inferred.
 */
export function buildProcessWorkflowSvg(workflow, options = {}) {
  if (!workflow || !Array.isArray(workflow.steps) || !Array.isArray(workflow.transitions)) {
    throw new TypeError("Workflow requires steps and transitions arrays.");
  }
  const steps = workflow.steps.map((step) => {
    if (!step || typeof step.id !== "string" || typeof step.label !== "string") {
      throw new TypeError("Every workflow step requires string id and label.");
    }
    const provenance = typeof step.sourceId === "string" && step.sourceId
      ? step.sourceId
      : "source_unspecified";
    const status = typeof step.verificationStatus === "string"
      ? step.verificationStatus
      : "verification_unspecified";
    return {
      id: step.id,
      label: step.label,
      status: `${status} · ${provenance}`
    };
  });
  const edges = workflow.transitions.map((transition) => {
    if (!transition || typeof transition.from !== "string" || typeof transition.to !== "string") {
      throw new TypeError("Every workflow transition requires from and to step ids.");
    }
    return {
      from: transition.from,
      to: transition.to,
      ...(typeof transition.label === "string" ? { label: transition.label } : {})
    };
  });
  return buildTechnicalDiagramSvg({
    title: typeof workflow.title === "string" ? workflow.title : "Documented process workflow",
    description: typeof workflow.description === "string"
      ? workflow.description
      : "Process steps and transitions supplied explicitly by the source record.",
    nodes: steps,
    edges
  }, options);
}
