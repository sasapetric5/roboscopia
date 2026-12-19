# Roboscopia Skills

Skills are procedural knowledge, not autonomous agents. They do not grant tools, permissions, network access, or write access.

## Quarantine policy

- Imported Skills are stored under `skills/quarantine/`.
- Quarantined means disabled; runtime loaders must not expose these Skills to agents.
- Every candidate requires provenance, licence/third-party notice review, security review, scope review, and tests.
- A Skill cannot grant itself capabilities or approve its own activation.
- Activation requires a separate reviewed change to the Skill Registry and policy tests.
- Evidence verification, rights decisions, publication eligibility, and catalogue mutation remain governed by their dedicated engines and fail-closed policies; human review is reserved for unresolved exceptions.

## Inventory

| Skill | Origin | Status | Intended use |
|---|---|---|---|
| `robotics-technical-research` | Adapted from Kalaris Labs / K-Dense MIT-licensed research Skill | Quarantined, disabled | Robotics/CNC technical claims and evidence provenance |
| `roboscopia-engineering-harness` | Adapted from workflow ideas in gstack (MIT), pstack (MIT), Matt Pocock Skills (MIT), and Karpathy's LLM Wiki pattern | Quarantined, disabled | Planning, architecture, TDD, review, QA, release evidence, and persistent source-linked knowledge maintenance |

No runtime loader or automatic activation is introduced by this directory.
