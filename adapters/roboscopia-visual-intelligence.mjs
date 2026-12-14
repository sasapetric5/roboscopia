import { readFile } from "node:fs/promises";
import { createVisualIntelligenceEngine } from "./visual-intelligence-engine.mjs";
import { createRoboscopiaVisualRenderers } from "./roboscopia-visual-renderers.mjs";

export async function loadRoboscopiaVisualIntelligenceEngine() {
  const registryUrl = new URL("../data/visual-presentation-types.json", import.meta.url);
  const registry = JSON.parse(await readFile(registryUrl, "utf8"));
  return createVisualIntelligenceEngine({
    presentationTypes: registry.presentationTypes,
    renderers: createRoboscopiaVisualRenderers(),
  });
}
