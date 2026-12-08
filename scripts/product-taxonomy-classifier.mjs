const TAXONOMY = [
  { id: "robotics.collaborative_robot", domain: "robotics", category: "collaborative_robot", aliases: ["cobot", "cobots", "collaborative robot", "collaborative robots", "kolaborativni robot", "kolaborativni roboti"] },
  { id: "robotics.industrial_robot", domain: "robotics", category: "industrial_robot", aliases: ["industrial robot", "industrial robots", "industrijski robot", "industrijski roboti", "robot arm", "robotic arm"] },
  { id: "robotics.humanoid", domain: "robotics", category: "humanoid", aliases: ["humanoid robot", "humanoid robots", "humanoidni robot", "humanoidni roboti"] },
  { id: "robotics.quadruped", domain: "robotics", category: "quadruped", aliases: ["quadruped", "quadruped robot", "four legged robot", "cetvoronozni robot", "četvoronožni robot"] },
  { id: "robotics.amr_agv", domain: "robotics", category: "amr_agv", aliases: ["amr", "agv", "autonomous mobile robot", "automated guided vehicle"] },
  { id: "cnc.milling", domain: "cnc", category: "milling", aliases: ["milling", "milling machine", "milling machines", "cnc mill", "cnc milling", "vertical mill", "horizontal mill", "glodalica", "glodalice", "cnc glodalica", "obradni centar"] },
  { id: "cnc.five_axis_machining", domain: "cnc", category: "five_axis_machining", aliases: ["5 axis machining", "5-axis machining", "five axis machining", "5 axis", "5-axis", "five-axis", "petoosna obrada", "petoosni", "petoosni obradni centar"] },
  { id: "cnc.turning", domain: "cnc", category: "turning", aliases: ["cnc turning", "turning center", "turning centre", "cnc lathe", "tokarski centar", "cnc strug"] },
  { id: "cnc.edm", domain: "cnc", category: "edm", aliases: ["edm", "wire edm", "sink eroding", "electrical discharge machining", "erozimat"] },
  { id: "components.robot_components", domain: "components", category: "robot_components", aliases: ["robot part", "robot parts", "robot component", "robot components", "robot spare part", "robot spare parts", "joint actuator", "robot joint", "robot gripper", "robotska komponenta", "delovi robota"] },
  { id: "components.cnc_components", domain: "components", category: "cnc_components", aliases: ["cnc part", "cnc parts", "cnc component", "cnc components", "cnc spare part", "cnc spare parts", "cnc spindle", "cnc controller", "cnc drive", "cnc motor", "cnc tool holder", "delovi cnc mašine", "delovi cnc masine"] },
  { id: "equipment.industrial_accessories", domain: "equipment", category: "industrial_accessories", aliases: ["industrial accessory", "industrial accessories", "robot accessory", "robot accessories", "cnc accessory", "cnc accessories", "industrial tooling", "workholding", "fixture", "fixtures", "pribor za cnc", "industrijski pribor"] }
];

function normalize(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function containsPhrase(text, phrase) {
  return ((" " + text + " ").includes(" " + normalize(phrase) + " "));
}

/**
 * Deterministic multi-label product classification.
 * This is a rules-based candidate classifier, not a trained ML model.
 * It never changes catalog records or approves publication.
 */
export function classifyProductTaxonomy({ title = "", description = "", manufacturer = "", model = "", suppliedCategory = "" } = {}) {
  const fields = [title, description, manufacturer, model, suppliedCategory].filter(value => typeof value === "string" && value.trim());
  const text = normalize(fields.join(" "));
  const matches = TAXONOMY.filter(entry => entry.aliases.some(alias => containsPhrase(text, alias)));
  const matchedCategories = matches.map(entry => ({
    id: entry.id,
    domain: entry.domain,
    category: entry.category,
    matchedAliases: entry.aliases.filter(alias => containsPhrase(text, alias))
  }));
  const domains = [...new Set(matchedCategories.map(item => item.domain))];
  const reviewRequired = matchedCategories.length === 0 || domains.length > 1;
  return {
    taxonomyVersion: "1.0.0",
    classifier: "deterministic_rules",
    status: reviewRequired ? "review_required" : "classified",
    categories: matchedCategories,
    domains,
    matchedTerms: [...new Set(matchedCategories.flatMap(item => item.matchedAliases))],
    reviewReasons: matchedCategories.length === 0
      ? ["no_supported_category_match"]
      : domains.length > 1 ? ["multiple_product_domains_detected"] : [],
    publicationEligible: false,
    catalogMutationAllowed: false
  };
}

export function getProductTaxonomy() {
  return TAXONOMY.map(({ id, domain, category, aliases }) => ({ id, domain, category, aliases: [...aliases] }));
}
