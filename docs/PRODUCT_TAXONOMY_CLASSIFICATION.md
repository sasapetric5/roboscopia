# Roboscopia product taxonomy and deterministic classification

**Version:** 1.1.0  
**Status:** initial controlled taxonomy and candidate classifier; not connected to production crawling or catalog publication.

## Classification contract

The classifier in `scripts/product-taxonomy-classifier.mjs` maps supplied product text to one or more canonical category IDs. It is deterministic and rules-based; it is not a trained machine-learning model.

A record can have multiple category memberships. For example, a 5-axis CNC milling machine is classified under both `cnc.milling` and `cnc.five_axis_machining`. These are complementary dimensions, not mutually exclusive choices.

## Initial taxonomy

| Domain | Category ID | Examples |
|---|---|---|
| Robotics | `robotics.collaborative_robot` | COBOT, collaborative robot |
| Robotics | `robotics.industrial_robot` | industrial robot, robot arm |
| Robotics | `robotics.humanoid` | humanoid robot |
| Robotics | `robotics.quadruped` | quadruped robot |
| Robotics | `robotics.amr_agv` | AMR, AGV |
| CNC | `cnc.milling` | milling, CNC mill, vertical/horizontal mill, glodalica |
| CNC | `cnc.five_axis_machining` | 5 Axis Machining, 5-axis, petoosna obrada |
| CNC | `cnc.turning` | CNC lathe, turning centre |
| CNC | `cnc.edm` | EDM, wire EDM |
| Components | `components.robot_components` | robot parts, grippers, joints |
| Components | `components.cnc_components` | CNC components and spare parts |
| Components | `components.robot_grippers_end_effectors` | robot grippers and end effectors |
| Components | `components.robot_actuators_drives` | robot actuators and drive units |
| Components | `components.robot_reducers_gearboxes` | harmonic, cycloidal and other robot reducers |
| Components | `components.robot_sensors_encoders` | robot sensors and joint encoders |
| Components | `components.robot_control_electronics` | robot controllers and control electronics |
| Components | `components.cnc_spindles` | CNC and milling spindles |
| Components | `components.cnc_controllers_drives` | CNC controllers and drives |
| Components | `components.cnc_motors_encoders` | CNC motors and encoders |
| Equipment | `equipment.cnc_tooling_workholding` | cutting tools, tool holders, fixtures and workholding |
| Equipment | `equipment.industrial_accessories` | tooling, fixtures, industrial accessories |

English and Serbian aliases are included where defined. The taxonomy is deliberately extensible; category IDs are stable identifiers and aliases are matching terms, not canonical identities.

## Review and safety rules

- No match returns `review_required`; it is not silently assigned to a catch-all category.
- Matches across distinct domains (for example, a mixed listing mentioning a cobot and CNC spindle) return `review_required` for human disambiguation.
- Multiple categories within one domain are allowed, including CNC milling plus five-axis machining.
- Classification output is only a candidate. It never verifies manufacturer identity, technical claims, compatibility, media rights or publication readiness.
- The classifier does not fetch URLs, crawl websites, mutate catalog data, write audit records or publish products.
- `publicationEligible` and `catalogMutationAllowed` remain false.

## Integration sequence

1. Validate taxonomy IDs and aliases with regression tests.
2. Map crawler candidates to this classifier using title, description and supplied metadata.
3. Preserve raw source text and matched aliases in the evidence package.
4. Send unknown, mixed-domain and conflicting candidates to the appropriate review queue.
5. Only after identity, evidence, rights and publication gates independently pass may a canonical record be considered.

The classifier is connected to the read-only crawler evidence pipeline and review queue. It does not claim that crawler providers or a production scheduler are active.
