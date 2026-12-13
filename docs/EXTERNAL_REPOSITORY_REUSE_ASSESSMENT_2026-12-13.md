# External Repository Reuse Assessment — Sculta, FreeHand, openset-llm

**Review date:** 2026-12-13  
**Target branch:** `staging/autonomous-production-cycle-pilot-100`  
**Decision type:** research and integration boundary only; no third-party code or model weights imported.

## Executive decision

| Project | License reviewed | Decision for Roboscopia | Reason |
|---|---|---|---|
| [Sculta](https://github.com/wrong-nebula/sculta) | GPL-3.0-or-later (workspace Cargo.toml and LICENSE) | Do not vendor or bundle. Keep as a separately evaluated CAD tool; reconsider only after legal review and an isolated deployment design. | Strong 3D/CAD/CNC capabilities, but copyleft licensing is incompatible with an unreviewed copy into the existing static site or distributable application. |
| [Microsoft FreeHand](https://github.com/microsoft/FreeHand) | MIT | Reuse design ideas only; do not adopt its execution runtime as-is. | Useful minimal agent harness and self-managed context, but explicitly has no sandbox and runs shell commands with the user's permissions. |
| [openset-llm](https://github.com/opensetlabs/openset-llm) | MIT engine; model weights and benchmark assets have separate terms | Candidate for a later isolated CPU inference benchmark, not for the browser or current Android workflow. | Linux x86-64 / AVX2 or AVX-512 runtime; model downloads and RAM requirements; server has no authentication by default. |

This assessment is not legal advice and does not replace review of the complete dependency tree, bundled assets, model terms or deployment obligations.

## 1. Sculta

### Confirmed repository capabilities

The reviewed repository describes a pure-Rust headless 3D modeling engine with CLI, WASM and MCP interfaces. Its documented capabilities include:

- Declarative geometry construction and strict-by-default mesh invariants.
- GLB, OBJ and STL import; GLB, STEP, 3MF, STL, OBJ, SVG and PNG export.
- Four-view and single-view software rendering plus SVG engineering drawings.
- An optional `sculta-cad` companion crate with STEP AP203/AP214/AP242 inspection/import, NURBS, parametric controls, geometric probing, ISO 286 fits and deterministic CNC DFM checks.
- Optional MCP tools for CAD inspection/import, CNC DFM, fits, parameters and probing.

The CAD companion is opt-in and is not part of the workspace default members. The MCP documentation describes a `--root` filesystem boundary; without a configured root, file access is unrestricted within the process user's permissions.

### Roboscopia fit

Potential future applications:
- Explanatory, procedurally generated mechanical assemblies.
- Parametric demonstration parts and CNC design-for-manufacturing education.
- STEP inspection and derived geometry diagnostics, when the source model and its rights permit the operation.
- Static GLB/PNG/SVG outputs that can be reviewed before any public display.

### Blocking conditions

- The workspace declares `GPL-3.0-or-later`; the repository LICENSE is GPLv3. Do not copy source files, bundle binaries/WASM, or link it into the public application without legal review of the intended distribution model.
- A generated model must not be presented as an official manufacturer CAD model or measured product geometry unless that provenance is established.
- Imported STEP/CAD files require document- and operation-specific rights clearance before retrieval, processing, storage, transformation or publication.
- CNC DFM results are geometry-dependent engineering diagnostics, not certified manufacturing or safety approval.
- Any service/MCP experiment must run in an isolated process/container with an explicit read/write root, resource limits, no production credentials and no public network exposure.

**Decision:** no vendoring, no production dependency and no public integration at this stage. A future isolated evaluation may compare output quality and performance without importing GPL code into Roboscopia.

## 2. Microsoft FreeHand

### Confirmed repository characteristics

The repository README describes a minimal agent harness that exposes one Bash tool and leaves planning/context decisions to the model. The reviewed LICENSE is MIT. The README explicitly warns that FreeHand has no sandbox and that model commands run with the user's permissions without confirmation. Its supported environments are macOS and Linux (including Linux under WSL2); native Windows is listed as not yet supported.

### Roboscopia fit

Potential ideas worth adapting independently:
- Compact tool descriptions and a small, composable tool surface.
- Explicit session history and context budgeting.
- Per-command runtime limits and detached-job tracking.
- Cost, latency and token accounting.
- Clear separation between agent planning and policy enforcement.

### Required Roboscopia safeguards

Do not adopt FreeHand's unrestricted shell execution. Any Roboscopia agent runtime must preserve:
- Least-privilege tool capabilities and explicit per-tool schemas.
- A sandbox or isolated worker for code and shell execution.
- Read-only repository access by default; write access only to a scoped staging workspace.
- No production secrets, DNS, deployments, main-branch writes or catalog publication.
- Rights Engine preflight before any source retrieval or asset operation.
- Immutable audit events, timeouts, output-size limits and retry/DLQ policy.
- Human review for ambiguous evidence and rights/IP concerns.

**Decision:** reuse architectural ideas only. No FreeHand runtime adoption or shell access is authorized by this assessment.

## 3. openset-llm

### Confirmed repository characteristics

The reviewed README documents an OpenAI-compatible local inference server for Linux x86-64 CPUs with AVX2 or AVX-512, with model choices and differing memory/download requirements. It documents a local API at `127.0.0.1:8080/v1`. The README warns that the server has no authentication and should remain bound to localhost unless protected by an authenticated front end.

The engine LICENSE is MIT. The repository's NOTICE distinguishes the engine from model weights and benchmark datasets; the listed Bonsai model weights are described as Apache-2.0, and some benchmark materials have separate licenses. The license for each selected model and all downloaded assets must be checked independently.

### Roboscopia fit

Potential future workloads for a controlled benchmark:
- First-pass classification of technical documents.
- Candidate extraction into structured JSON for later deterministic validation.
- Language detection and routing.
- Low-risk metadata tagging and deduplication suggestions.

It must not independently verify specifications, infer missing values, approve rights, or publish catalog records.

### Constraints

- Not a browser-side model and not a Cloudflare Pages runtime.
- Requires a compatible Linux x86-64 host; the README does not describe Android/ARM deployment as a supported target.
- Model download size, RAM, CPU instruction support and latency must be measured on the actual host.
- Keep API bound to localhost or behind authentication; never expose the unauthenticated server publicly.
- Pin engine release, model identifier, model checksum, model license and benchmark conditions.
- Compare quality and throughput against existing available models before deciding whether it adds value.

**Decision:** defer to a later server-side benchmark. No model download, server deployment or paid infrastructure is authorized.

## 4. Recommended implementation boundary

Roboscopia should remain the system of record and policy authority. External engines, if approved later, must be replaceable workers behind narrow adapters:

```text
Roboscopia job queue
  -> policy preflight (rights, scope, resource limits)
  -> isolated adapter / worker
  -> output quarantine
  -> validation (schema, hashes, provenance, geometry/evidence checks)
  -> human review when required
  -> existing publication-readiness gates
```

Worker output is untrusted until validated. A successful tool exit code does not establish factual accuracy, rights clearance, geometric validity for manufacture, or publication eligibility.

## 5. Pilot acceptance criteria

A future pilot must satisfy all of the following before any integration decision:

1. Run outside the public frontend and outside production credentials.
2. Pin exact upstream commit/release and record all transitive dependencies and licenses.
3. Produce reproducible test fixtures and checksums.
4. Enforce CPU, memory, time, filesystem and network limits.
5. Preserve source/configuration identity, units, provenance and uncertainty.
6. Reject malformed, incomplete or out-of-scope outputs.
7. Pass focused tests and the full Roboscopia CI suite.
8. Have a documented rollback path and no changes to `main`, production, canonical catalog data or public publication state.

## Source files reviewed

- Sculta: `README.md`, root `Cargo.toml`, `LICENSE`, `crates/sculta-cad/README.md`, `docs/reference/cli.md`, `crates/sculta-mcp/src/main.rs`.
- FreeHand: `README.md`, `LICENSE`.
- openset-llm: `README.md`, `LICENSE`, `NOTICE`.
- Roboscopia: `README.md`, `docs/VISUAL_INTELLIGENCE_SYSTEM.md`, staging repository tree.

## Explicit non-actions

This review did not clone or vendor any of the three repositories, install a model, run an external executable, create a server, change the canonical catalog, alter `main`, merge PRs or deploy production.
