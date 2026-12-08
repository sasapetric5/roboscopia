/**
 * Deterministic query planning for Roboscopia product discovery.
 * Produces search-intent records only: no network calls, crawling, rights decisions,
 * evidence verification, publication approval or catalogue mutation.
 */
const TARGETS = [
  { id: "robotics.collaborative_robot", domain: "robotics", label: "collaborative robots", sr: "kolaborativni roboti", terms: ["cobot", "collaborative robot", "collaborative robot models"] },
  { id: "robotics.industrial_robot", domain: "robotics", label: "industrial robots", sr: "industrijski roboti", terms: ["industrial robot", "industrial robot arm", "industrial robot models"] },
  { id: "robotics.humanoid", domain: "robotics", label: "humanoid robots", sr: "humanoidni roboti", terms: ["humanoid robot", "humanoid robot models", "humanoid robotics"] },
  { id: "robotics.quadruped", domain: "robotics", label: "quadruped robots", sr: "četvoronožni roboti", terms: ["quadruped robot", "four-legged robot", "quadruped robot models"] },
  { id: "robotics.amr_agv", domain: "robotics", label: "AMR and AGV mobile robots", sr: "AMR i AGV mobilni roboti", terms: ["autonomous mobile robot AMR", "automated guided vehicle AGV", "AMR AGV models"] },
  { id: "cnc.milling", domain: "cnc", label: "CNC milling machines", sr: "CNC glodalice", terms: ["CNC milling machine", "vertical machining center", "horizontal machining center"] },
  { id: "cnc.five_axis_machining", domain: "cnc", label: "5-axis CNC machining centers", sr: "petoosni CNC obradni centri", terms: ["5-axis CNC machining center", "five-axis machining center", "5-axis milling machine"] },
  { id: "cnc.turning", domain: "cnc", label: "CNC turning machines", sr: "CNC strugovi", terms: ["CNC turning center", "CNC lathe", "turning machine models"] },
  { id: "cnc.edm", domain: "cnc", label: "EDM machines", sr: "EDM mašine", terms: ["wire EDM machine", "die-sinking EDM machine", "electrical discharge machining"] },
  { id: "components.robot_components", domain: "components", label: "robot components and spare parts", sr: "komponente i rezervni delovi robota", terms: ["robot components", "robot spare parts", "robot replacement parts"] },
  { id: "components.cnc_components", domain: "components", label: "CNC machine components and spare parts", sr: "komponente i rezervni delovi CNC mašina", terms: ["CNC machine components", "CNC spare parts", "CNC replacement parts"] },
  { id: "components.robot_grippers_end_effectors", domain: "components", label: "robot grippers and end effectors", sr: "hvataljke i završni alati robota", terms: ["robot gripper", "robot end effector", "industrial robot gripper models"] },
  { id: "components.robot_actuators_drives", domain: "components", label: "robot actuators and drives", sr: "aktuatori i pogoni robota", terms: ["robot actuator", "robot joint actuator", "robot servo drive"] },
  { id: "components.robot_reducers_gearboxes", domain: "components", label: "robot reducers and gearboxes", sr: "reduktori i prenosnici robota", terms: ["robot harmonic drive", "robot cycloidal reducer", "robot gearbox"] },
  { id: "components.robot_sensors_encoders", domain: "components", label: "robot sensors and encoders", sr: "senzori i enkoderi robota", terms: ["robot sensor", "robot joint encoder", "robot force torque sensor"] },
  { id: "components.robot_control_electronics", domain: "components", label: "robot controllers and control electronics", sr: "kontroleri i upravljačka elektronika robota", terms: ["industrial robot controller", "robot control cabinet", "robot control unit"] },
  { id: "components.cnc_spindles", domain: "components", label: "CNC spindles", sr: "CNC vretena", terms: ["CNC spindle", "milling machine spindle", "machine tool spindle"] },
  { id: "components.cnc_controllers_drives", domain: "components", label: "CNC controllers and drives", sr: "CNC kontroleri i pogoni", terms: ["CNC controller", "CNC servo drive", "CNC control unit"] },
  { id: "components.cnc_motors_encoders", domain: "components", label: "CNC motors and encoders", sr: "CNC motori i enkoderi", terms: ["CNC servo motor", "CNC motor encoder", "CNC spindle motor"] },
  { id: "equipment.cnc_tooling_workholding", domain: "equipment", label: "CNC tooling and workholding", sr: "CNC alati i stezni pribor", terms: ["CNC cutting tools", "CNC tool holders", "CNC workholding fixtures"] },
  { id: "equipment.industrial_accessories", domain: "equipment", label: "industrial accessories", sr: "industrijski pribor", terms: ["industrial robot accessories", "CNC machine accessories", "industrial automation accessories"] }
];

function cleanHint(value, field) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > 120 || /[\\r\\n]/.test(value)) {
    throw new TypeError(`INVALID_DISCOVERY_${field.toUpperCase()}`);
  }
  const clean = value.trim().replace(/\\s+/g, " ");
  return clean || null;
}

export function planProductDiscoveryQueries({
  categories,
  manufacturer,
  model,
  partNumber,
  locale = "en",
  maxQueriesPerCategory = 3
} = {}) {
  if (categories !== undefined && (!Array.isArray(categories) || categories.length === 0 ||
      categories.length > TARGETS.length || categories.some(value => typeof value !== "string"))) {
    throw new TypeError("INVALID_DISCOVERY_CATEGORIES");
  }
  if (!["en", "sr", "both"].includes(locale)) throw new TypeError("INVALID_DISCOVERY_LOCALE");
  if (!Number.isSafeInteger(maxQueriesPerCategory) || maxQueriesPerCategory < 1 || maxQueriesPerCategory > 5) {
    throw new TypeError("INVALID_DISCOVERY_QUERY_LIMIT");
  }
  const hints = {
    manufacturer: cleanHint(manufacturer, "manufacturer"),
    model: cleanHint(model, "model"),
    partNumber: cleanHint(partNumber, "part_number")
  };
  const requested = categories ?? TARGETS.map(target => target.id);
  const selected = requested.map(id => TARGETS.find(target => target.id === id)).filter(Boolean);
  const unknownCategories = [...new Set(requested.filter(id => !TARGETS.some(target => target.id === id)))];
  const sourceIntents = locale === "sr"
    ? [
        { id: "official_manufacturer", suffix: "zvanična stranica proizvođača", priority: 1, sourceTypes: ["manufacturer_product_page"] },
        { id: "technical_datasheet", suffix: "tehnički list specifikacija PDF proizvođač", priority: 2, sourceTypes: ["manufacturer_datasheet", "manufacturer_specification"] },
        { id: "official_manual_catalog", suffix: "zvanično uputstvo katalog tehnička dokumentacija proizvođača", priority: 3, sourceTypes: ["manufacturer_manual", "manufacturer_catalog"] }
      ]
    : [
        { id: "official_manufacturer", suffix: "official manufacturer product page", priority: 1, sourceTypes: ["manufacturer_product_page"] },
        { id: "technical_datasheet", suffix: "manufacturer technical datasheet specifications PDF", priority: 2, sourceTypes: ["manufacturer_datasheet", "manufacturer_specification"] },
        { id: "official_manual_catalog", suffix: "official manufacturer manual product catalog technical documentation", priority: 3, sourceTypes: ["manufacturer_manual", "manufacturer_catalog"] }
      ];
  const queries = selected.map(target => {
    const terms = locale === "sr" ? [target.sr, ...target.terms.slice(0, 2)] :
      locale === "both" ? [target.terms[0], target.sr, ...target.terms.slice(1)] : target.terms;
    const uniqueTerms = [...new Set(terms)].slice(0, maxQueriesPerCategory);
    const hintParts = [hints.manufacturer, hints.model, hints.partNumber].filter(Boolean);
    const queryPlans = uniqueTerms.map((term, index) => {
      const intent = sourceIntents[index % sourceIntents.length];
      const query = [...hintParts, term, intent.suffix].join(" ");
      return {
        query,
        sourceIntent: intent.id,
        sourcePriority: intent.priority,
        preferredSourceTypes: [...intent.sourceTypes]
      };
    });
    return {
      categoryId: target.id,
      domain: target.domain,
      queries: queryPlans.map(item => item.query),
      queryPlans,
      sourcePriority: ["official_manufacturer", "technical_datasheet", "official_manual_catalog"],
      hintsApplied: Object.fromEntries(Object.entries(hints).filter(([, value]) => value !== null).map(([key]) => [key, true]))
    };
  });
  return {
    plannerVersion: "1.1.0",
    status: unknownCategories.length ? "review_required" : "planned",
    queries,
    unknownCategories,
    queryCount: queries.reduce((total, item) => total + item.queries.length, 0),
    hintsUsed: Object.fromEntries(Object.entries(hints).filter(([, value]) => value !== null)),
    sideEffects: {
      networkRequestsPerformed: false,
      crawlerStarted: false,
      rightsChecked: false,
      evidenceVerified: false,
      publicationApproved: false,
      catalogMutationAllowed: false
    }
  };
}

export function getProductDiscoveryTargets() {
  return TARGETS.map(({ id, domain, label, sr }) => ({ id, domain, label, sr }));
}
