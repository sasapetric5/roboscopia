/**
 * PAROL6 claim atomizer.
 * Splits only facts explicitly present in the curated Evidence Package.
 * Every atom retains its parent claim and original locator. No inference,
 * normalization of disputed wording, factual approval, or catalog mutation.
 */
const DEFINITIONS = {
  "Degrees of freedom": [
    ["revolute_joint_count", 6, "joints", "Six revolute joints"],
  ],
  "Reach": [
    ["reach_to_flange", 408, "mm", "Measured from axis of joint 1; flange endpoint"],
    ["reach_to_standard_pneumatic_gripper_tcp", 434, "mm", "Measured from axis of joint 1; standard pneumatic gripper TCP endpoint"],
  ],
  "Payload": [
    ["payload_near_base", 1, "kg", "Near base; tool inclusion corroborated only by p.215"],
    ["payload_full_workspace", 0.5, "kg", "Package wording: across full workspace; p.215 wording: at full reach; tool included on p.215; wording discrepancy requires human review"],
  ],
  "Repeatability": [
    ["repeatability", 0.1, "mm", "Repeatability, not microstep size; manual notes real resolution under load is coarser"],
  ],
  "Weight": [["robot_mass", 5.5, "kg", "Robot weight as stated in specifications"]],
  "Material": [
    ["printed_part_material", "PETG", "", "3D-printed parts"],
    ["shaft_and_bearing_material", "steel", "", "Shafts and bearings"],
  ],
  "Motors": [
    ["motor_type", "NEMA 17 stepper", "", "One motor per joint"],
    
  ],
  "Gearing": [
    ["planetary_gearbox_joints", "2, 3, 6", "joint numbers", "Planetary gearboxes"],
    ["htd3_belt_joints", "1, 3, 4, 5", "joint numbers", "HTD3 belts"],
  ],
  "Position reference": [
    ["limit_switch_joints", "2, 3, 5", "joint numbers", "Limit switches"],
    ["inductive_sensor_joints", "1, 4, 6", "joint numbers", "Inductive sensors"],
    ["joint_encoders", 0, "encoders", "Manual states there are no joint encoders"],
  ],
  "Brakes": [
    ["brake_presence", false, "", "No brakes"],
    ["power_loss_behavior", "arm falls", "", "When motors lose power"],
  ],
  "Power supply": [
    ["recommended_supply_voltage", 24, "V DC", "Recommended supply voltage"],
    ["recommended_supply_current", 5, "A", "Recommended current at 24 V DC"],
    ["minimum_supply_voltage", 18, "V", "Minimum voltage"],
  ],
  "Power consumption": [
    ["typical_power_consumption", 40, "W", "Approximate; typical operating consumption"],
  ],
  "Controller": [
    ["controller_board", "PAROL6 control board", "", "Controller board"],
    ["controller_mcu", "STM32F446", "", "Microcontroller on control board"],
    ["motor_driver_count", 6, "drivers", "Six TMC5160 drivers"],
    ["motor_driver_model", "TMC5160", "", "Motor driver model"],
  ],
  "PC connection": [
    ["pc_connection", "USB", "", "Physical PC connection"],
    ["serial_baud_rate", 3, "Mbaud", "Serial connection baud rate"],
    ["command_cycle", 100, "Hz", "Command cycle frequency"],
  ],
  "Inputs and outputs": [
    ["isolated_input_count", 2, "inputs", "Isolated inputs"],
    ["isolated_output_count", 2, "outputs", "Isolated outputs"],
    ["emergency_stop_input", true, "", "E-stop input present"],
  ],
  "Buses": [
    ["populated_can_bus_count", 1, "bus", "CAN bus for electric grippers"],
    ["unpopulated_can_bus_count", 1, "bus", "Second bus is present on board but not populated"],
  ],
  "Tool connections": [
    ["tool_connector", "M8 4-pin", "", "Gripper connector at forearm"],
    ["tool_connector_voltage", 24, "V", "Connector supply"],
    ["tool_connector_bus", "CAN", "", "Connector communication bus"],
    ["pneumatic_line_count", 2, "lines", "From base to forearm"],
    ["pneumatic_tube_diameter", 4, "mm", "Tube diameter"],
  ],
  "Mounting": [
    ["base_hole_count", 6, "holes", "Base mounting holes"],
    ["profile_spacing", "30 × 30", "mm", "Spacing for aluminium profiles"],
    ["mounting_method", "clamps", "", "Clamps also stated"],
  ],
  "Operating temperature": [
    ["operating_temperature", "room temperature", "", "Printed parts limit motor temperatures; see currents and temperatures section"],
  ],
  "Joint ranges": [
    ["joint_1_range", 194.8, "°", "J1 total range; ±97.4°"],
    ["joint_1_half_range", 97.4, "°", "J1 symmetric half-range"],
    ["joint_2_range", 113.4, "°", "J2 total range"],
    ["joint_3_range", 189.1, "°", "J3 total range"],
    ["joint_4_range", 229.2, "°", "J4 total range; ±114.6°"],
    ["joint_4_half_range", 114.6, "°", "J4 symmetric half-range"],
    ["joint_5_range", 240.6, "°", "J5 total range; ±120.3°"],
    ["joint_5_half_range", 120.3, "°", "J5 symmetric half-range"],
    ["joint_6_software_range", 360, "°", "Software range; mechanically unlimited; additional constraints referenced in manual"],
  ],
  "Speed limits": [
    ["joint_1_python_api_max_speed", 132, "°/s", "Joint 1; Python API maximum speed; PDF p.54"],
    ["joint_1_python_api_acceleration", 395, "°/s²", "Joint 1; Python API acceleration; PDF p.54"],
    ["joint_1_commander_max_speed", 57, "°/s", "Joint 1; Commander maximum speed; PDF p.54"],
    ["joint_2_python_api_max_speed", 70, "°/s", "Joint 2; Python API maximum speed; PDF p.54"],
    ["joint_2_python_api_acceleration", 211, "°/s²", "Joint 2; Python API acceleration; PDF p.54"],
    ["joint_2_commander_max_speed", 51, "°/s", "Joint 2; Commander maximum speed; PDF p.54"],
    ["joint_3_python_api_max_speed", 99, "°/s", "Joint 3; Python API maximum speed; PDF p.54"],
    ["joint_3_python_api_acceleration", 298, "°/s²", "Joint 3; Python API acceleration; PDF p.54"],
    ["joint_3_commander_max_speed", 62, "°/s", "Joint 3; Commander maximum speed; PDF p.54"],
    ["joint_4_python_api_max_speed", 141, "°/s", "Joint 4; Python API maximum speed; PDF p.55"],
    ["joint_4_python_api_acceleration", 422, "°/s²", "Joint 4; Python API acceleration; PDF p.55"],
    ["joint_4_commander_max_speed", 309, "°/s", "Joint 4; Commander maximum speed; PDF p.55"],
    ["joint_5_python_api_max_speed", 141, "°/s", "Joint 5; Python API maximum speed; PDF p.55"],
    ["joint_5_python_api_acceleration", 422, "°/s²", "Joint 5; Python API acceleration; PDF p.55"],
    ["joint_5_commander_max_speed", 309, "°/s", "Joint 5; Commander maximum speed; PDF p.55"],
    ["joint_6_python_api_max_speed", 152, "°/s", "Joint 6; Python API maximum speed; PDF p.55"],
    ["joint_6_python_api_acceleration", 456, "°/s²", "Joint 6; Python API acceleration; PDF p.55"],
    ["joint_6_commander_max_speed", 124, "°/s", "Joint 6; Commander maximum speed; PDF p.55"],
    ["tool_linear_api_speed", 200, "mm/s", "Tool linear; Python API maximum speed; PDF p.55"],
    ["tool_linear_api_acceleration", 550, "mm/s²", "Tool linear; Python API acceleration; PDF p.55"],
    ["tool_linear_commander_speed", 60, "mm/s", "Tool linear; Commander maximum speed; PDF p.55"],
    ["tool_angular_api_speed", 100, "°/s", "Tool angular; Python API maximum speed; PDF p.55"],
    ["tool_angular_api_acceleration", 275, "°/s²", "Tool angular; Python API acceleration; PDF p.55"],
    ["tool_angular_commander_speed", 25, "°/s", "Tool angular; Commander maximum speed; PDF p.55"],
  ],
};

export function atomizeParol6Claims(evidencePackage) {
  const claims = evidencePackage?.extraction?.claims;
  if (!Array.isArray(claims) || claims.length !== 21) {
    throw new Error("PAROL6 atomizer requires the canonical 21-claim package.");
  }
  const seen = new Set();
  const atoms = [];
  for (const [parentClaimIndex, claim] of claims.entries()) {
    const definitions = DEFINITIONS[claim.field];
    if (!definitions || seen.has(claim.field)) {
      throw new Error(`Missing or duplicate atomization definition for claim field: ${claim.field}`);
    }
    seen.add(claim.field);
    for (const [ordinal, [specification, value, unit, qualifier]] of definitions.entries()) {
      atoms.push({
        atomId: `parol6-${String(parentClaimIndex + 1).padStart(2, "0")}-${String(ordinal + 1).padStart(2, "0")}`,
        parentClaimIndex,
        parentField: claim.field,
        parentValue: claim.value,
        specification,
        value,
        unit,
        qualifier,
        sourceLocator: claim.locator,
        sourceClaimStatus: claim.status,
        factualVerification: "not_performed",
        humanReview: "pending",
        publicationEligible: false,
      });
    }
  }
  if (seen.size !== 21) throw new Error("PAROL6 atomizer did not cover all 21 parent claims.");
  return {
    schemaVersion: "1.0.0",
    parentClaimCount: claims.length,
    atomCount: atoms.length,
    atoms,
    policy: { factualVerificationPerformed: false, humanApproval: false, catalogMutationAllowed: false, publicationEligible: false },
  };
}
