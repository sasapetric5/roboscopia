# Kinematic structure and digital-twin readiness

This unit adds a source-backed schematic kinematic-chain renderer and a fail-closed readiness evaluator.

## Kinematic chain

The SVG renderer accepts only configuration-bound joints with an identifier, joint type, coordinate frame, source ID, evidence reference and `verificationStatus: "verified"`. It displays source identifiers and explicitly labels the output as a schematic, not to scale, and not a digital twin. Diagram spacing is purely presentational; no physical dimensions, joint limits, motion, collision or safety properties are inferred.

## Digital-twin readiness

`evaluateDigitalTwinReadiness(data)` requires:
- a configuration ID;
- validated geometry with a 64-character SHA-256, source/evidence references, and asset-scoped `PUBLIC_DISPLAY` permission plus decision reference;
- a validated, versioned kinematic model bound to the same configuration;
- one verified, source-backed joint record per declared axis;
- explicit simulation assumptions with descriptions and impact statements.

A successful result is `ready_for_review`, not publication approval. `publicationAllowed` remains false. This validator does not prove physical fidelity, safety, collision freedom, controller compatibility or manufacturer approval.

## Non-goals

No remote CAD acquisition, rendering of third-party geometry, live machine control, G-code execution, motion simulation, publication, catalog mutation, Cloudflare configuration or deployment is performed.
