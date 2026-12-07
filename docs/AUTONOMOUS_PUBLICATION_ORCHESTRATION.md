# Autonomous publication orchestration

`runAutonomousPublication` connects the upstream Source Verification report,
Evidence Matching report and per-asset Rights Decision results to the ten-gate
readiness engine and autonomous publication controller.

The orchestrator does not create evidence or infer rights. It can automatically
publish only when the three evidence/rights gates and all seven independent
quality gates pass. Unsupported new claims are held for verification; failed
rights are blocked. Durable audit, exception queue and canonical writer remain
injected infrastructure adapters.

The publication callback receives the stable candidate ID and deterministic
readiness decision ID from the controller. The production writer must enforce
idempotency on that decision ID before changing public catalog/page state.
