# Runtime Orchestrator

The runtime orchestrator is the deterministic composition root for the Roboscopia
Model Intelligence runtime. It joins the seven-slot provider inventory, provider
adapter contracts, task-specific benchmark qualification, quota/health readiness,
and the offline runtime simulator.

## Safety boundary

- The orchestrator never reads or returns secret values.
- Provider adapter payload contracts are not treated as a working HTTP transport.
  Current adapters declare `transportImplemented: false`; therefore the live
  readiness plan remains blocked until a separately reviewed transport exists.
- The runtime plan is always plan-only. This module cannot authorize live inference.
- Offline simulation is opt-in and is kept separate from the execution plan.
- No network request, paid request, catalog mutation, evidence approval, or
  publication is performed.

## Inputs and outputs

Call `orchestrateModelRuntime({ taskFamily, env, benchmarkSummary,
quotaByGroup, healthByCredential, policy, simulation })`.

The result contains the provider inventory, adapter contract/transport status,
fail-closed runtime plan, optional simulation result, and explicit zero-side-effect
diagnostics. A benchmark with `no_winner`, unknown/exhausted quota, unhealthy
provider, missing credentials, or absent transport cannot produce a ready plan.

## Next implementation boundary

A separately authorized transport layer must implement bounded HTTPS requests,
secret injection at the transport boundary, abort/deadline enforcement, response
normalization, safe diagnostics, and quota/health persistence. Live inference
must remain disabled until owner authorization and end-to-end tests cover the
real provider endpoints. This PR does not install secrets or activate providers.
