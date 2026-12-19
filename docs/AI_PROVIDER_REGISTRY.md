# Roboscopia AI Provider Registry

**Status:** registry foundation only; no credentials imported, no provider activated, no external AI request performed.

## Scope

Roboscopia has its own AI provider inventory, Worker secret bindings, activation flags, model verification, quota groups and free-use confirmations. CEOAI remains a separate Worker. No CEOAI secret, account quota, environment binding or runtime endpoint is shared.

The registry adapts provider-pool patterns from the owner-controlled `sasapetric5/CEOAI-WORKER` implementation: capability-aware selection, explicit free-use gates, per-provider cooldown/failover policy and credential lifecycle status. The Roboscopia module is independently implemented and does not import or call CEOAI.

## Initial owner-provided inventory

| Credential slot | Provider | Requested model | Secret binding |
|---|---|---|---|
| nvidia-1 | NVIDIA | `nvidia/nemotron-3-ultra-550b-a55` | `ROBO_NVIDIA_API_KEY_1` |
| nvidia-2 | NVIDIA | `nvidia/nemotron-3-ultra-550b-a55` | `ROBO_NVIDIA_API_KEY_2` |
| moonshot-1 | Moonshot AI | `moonshotai/kimi-k3.1-pro` | `ROBO_MOONSHOT_API_KEY` |
| gemini-1 | Google Gemini | Not selected | `ROBO_GEMINI_API_KEY_1` |
| gemini-2 | Google Gemini | Not selected | `ROBO_GEMINI_API_KEY_2` |
| mistral-1 | Mistral | Not selected | `ROBO_MISTRAL_API_KEY` |
| openrouter-1 | OpenRouter | Not selected | `ROBO_OPENROUTER_API_KEY` |

Model identifiers supplied by the owner are recorded as requested values, not verified API model identifiers. Gemini, Mistral and OpenRouter model IDs must be selected and verified before activation.

## Fail-closed activation

A credential is eligible only when all of the following are true:

1. Its exact Roboscopia Worker secret binding exists.
2. Its per-credential `ROBO_AI_ENABLE_*` flag is the literal string `"true"`.
3. The provider model has been checked and its `ROBO_AI_MODEL_VERIFIED_*` flag is the literal string `"true"`.
4. The exact provider/model free-use and data-handling terms have been checked and `ROBO_AI_FREE_CONFIRMED_*` is the literal string `"true"`.

All gates default to false. Credentials alone never activate a provider. This foundation does not perform a health check or send data to a provider.

## Quota and billing safety

- `paidUseAllowed` is always false in this registry.
- No paid model or paid fallback is permitted.
- If the free allocation is exhausted, the future router must pause/queue the task or return a partial result.
- NVIDIA's two key slots share one default quota group; Gemini's two key slots share one default quota group. Multiple keys must not be used to bypass provider/account-level limits.
- A future adapter may try a second key after a definite authentication failure, but quota/rate-limit cooldown must apply to the shared account quota group.
- Provider limits, model availability, terms and billing state must be checked against current official provider documentation and the owner's account before enabling any slot.

## Security boundary

- Only secret binding names are present in source code. Secret values must be configured in the Roboscopia Worker environment and must never be committed to Git, placed in public JavaScript, returned by status endpoints or written to logs.
- Roboscopia bindings use the `ROBO_*` namespace and are separate from CEOAI.
- The inventory/status functions return only booleans, IDs, model metadata and secret binding names; they never return credential values.
- This module performs no network access, model execution, quota mutation, catalog mutation, evidence approval, rights decision or publication.

## Next integration steps

1. Verify exact model IDs and provider API compatibility from official documentation.
2. Confirm account-level free allocation, data-use terms and any billing requirements.
3. Add bounded provider adapters and provider-specific response/error classification.
4. Connect the adapters to the Roboscopia Worker using separate secrets and account-scoped quota storage.
5. Test real discovery/document-processing tasks with synthetic or explicitly approved non-sensitive input.
6. Keep AI outputs as unverified candidates; only the existing evidence, rights and unified publication gates can authorize publication.
