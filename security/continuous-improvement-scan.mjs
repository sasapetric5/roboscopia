/**
 * Focused static capability scanner for the Roboscopia Continuous Improvement analyzer.
 * This is not a general-purpose SAST tool; it checks the explicit no-capability boundary.
 */
const RULES = Object.freeze([
  { id: "CI001", name: "No dynamic code execution", pattern: /\\beval\\s*\\(|\\bnew\\s+Function\\s*\\(|\\bFunction\\s*\\(/ },
  { id: "CI002", name: "No direct network primitives", pattern: /\\bfetch\\s*\\(|\\bXMLHttpRequest\\b|\\bWebSocket\\b/ },
  { id: "CI003", name: "No process or environment access", pattern: /\\bprocess\\s*\\./ },
  { id: "CI004", name: "No child process or raw network modules", pattern: /\\bchild_process\\b|\\bnode:child_process\\b|\\bnode:net\\b|\\bnode:http\\b/ },
  { id: "CI005", name: "No filesystem write primitives", pattern: /\\b(?:writeFile|writeFileSync|appendFile|appendFileSync|unlink|unlinkSync|rmSync)\\s*\\(/ },
]);

export function scanContinuousImprovementSource(source) {
  if (typeof source !== "string" || source.length > 250000) {
    throw new TypeError("INVALID_SCANNER_SOURCE");
  }
  const rules = RULES.map(rule => ({
    id: rule.id,
    name: rule.name,
    shortDescription: { text: rule.name },
    fullDescription: { text: "The Continuous Improvement analyzer must remain deterministic and read-only." },
    defaultConfiguration: { level: "error" },
    properties: { tags: ["security", "capability-boundary"] },
  }));
  const results = [];
  for (const rule of RULES) {
    const match = rule.pattern.exec(source);
    if (match) {
      const line = source.slice(0, match.index).split("\\n").length;
      results.push({
        ruleId: rule.id,
        level: "error",
        message: { text: rule.name + " capability detected." },
        locations: [{ physicalLocation: { artifactLocation: { uri: "agents/continuous-improvement.mjs" }, region: { startLine: line } } }],
      });
    }
  }
  return {
    version: "2.1.0",
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    runs: [{
      tool: { driver: { name: "Roboscopia Focused Capability Boundary Scanner", informationUri: "https://github.com/sasapetric5/roboscopia", rules } },
      results,
    }],
  };
}
