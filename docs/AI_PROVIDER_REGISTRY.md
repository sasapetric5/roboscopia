# Roboscopia AI Provider Registry

**Status:** registry foundation only; no credentials imported, no provider activated, no external AI request performed.  
**Pricing/model review:** 2026-12-19.

## Scope

Roboscopia has its own AI provider inventory, Worker secret bindings, activation flags, model verification, quota groups and free-use confirmations. CEOAI remains a separate Worker. No CEOAI secret, account quota, environment binding or runtime endpoint is shared.

The registry adapts provider-pool patterns from the owner-controlled `sasapetric5/CEOAI-WORKER` implementation: capability-aware selection, explicit free-use gates, per-provider cooldown/failover policy and credential lifecycle status. The Roboscopia module is independently implemented and does not import or call CEOAI.

## Initial owner-provided inventory

| Credential slot | Provider | Model / alias | Secret binding | Free-only status |
|---|---|---|---|---|
| nvidia-1 | NVIDIA | `nvidia/nemotron-3-ultra-550b-a55b` | `ROBO_NVIDIA_API_KEY_1` | Potentially free hosted endpoint; account quota must be confirmed |
| nvidia-2 | NVIDIA | `nvidia/nemotron-3-ultra-550b-a55b` | `ROBO_NVIDIA_API_KEY_2` | Potentially free hosted endpoint; account quota must be confirmed |
| moonshot-1 | Moonshot AI | `kimi-k3.1-pro` (OpenRouter alias: `moonshotai/kimi-k3.1-pro`) | `ROBO_MOONSHOT_API_KEY` | Blocked: direct Kimi K3.1 Pro API requires a successful top-up (minimum USD 1) |
| gemini-1 | Google Gemini | Not selected | `ROBO_GEMINI_API_KEY_1` | Potentially free; project/model eligibility must be confirmed |
| gemini-2 | Google Gemini | Not selected | `ROBO_GEMINI_API_KEY_2` | Potentially free; project/model eligibility must be confirmed |
| mistral-1 | Mistral | Not selected | `ROBO_MISTRAL_API_KEY` | Blocked on Free mode: no API inference allowance |
| openrouter-1 | OpenRouter | `openrouter/free` | `ROBO_OPENROUTER_API_KEY` | Free router; enforce no-credit daily limit |

## Verified API/model facts

- **NVIDIA Nemotron 3 Ultra:** the correct hosted model identifier is `nvidia/nemotron-3-ultra-550b-a55b` (note the final `b`). NVIDIA documents the OpenAI-compatible endpoint `https://integrate.api.nvidia.com/v1/chat/completions` and bearer authentication. The model page advertises a free API endpoint, but Roboscopia must still confirm the actual account quota and usage terms before activation.  
  Official references: https://build.nvidia.com/nvidia/nemotron-3-ultra-550b-a55b/apireference and https://build.nvidia.com/nvidia/nemotron-3-ultra-550b-a55b/build
- **Moonshot Kimi K3.1 Pro:** the direct Moonshot API model ID is `kimi-k3.1-pro`, using `https://api.moonshot.ai/v1` and `MOONSHOT_API_KEY`. The official guide states that access requires a successful top-up of at least USD 1; it is therefore blocked by Roboscopia's no-paid-use policy. The `moonshotai/kimi-k3.1-pro` identifier is the OpenRouter model slug, and OpenRouter currently lists non-zero token prices for it.  
  Official references: https://platform.kimi.ai/docs/guide/kimi-k3-1-pro-quickstart, https://platform.kimi.ai/docs/pricing/chat, and https://openrouter.ai/moonshotai/kimi-k3.1-pro
- **Mistral:** Free mode includes Vibe/Studio allowance but no API inference usage. API requests require a plan that includes API usage or prepaid credits. It remains blocked unless a separate paid-use decision is made.  
  Official references: https://docs.mistral.ai/admin/billing-usage/usage-limits/ and https://docs.mistral.ai/admin/billing-usage/subscriptions
- **Google Gemini:** a free tier exists for eligible projects/models, but eligibility and quota are project- and model-specific. The Roboscopia project must be confirmed as eligible without enabling billing.  
  Official references: https://ai.google.dev/gemini-api/docs/pricing and https://ai.google.dev/gemini-api/docs/rate-limits
- **OpenRouter:** `openrouter/free` routes requests only to currently available free models. The current documentation lists 20 requests/minute and 50 requests/day for free variants without a credit purchase; the higher daily cap is tied to purchasing credits and is not permitted in Roboscopia's zero-paid mode. The Kimi K3.1 Pro OpenRouter slug is a paid model, not the free router.  
  Official references: https://openrouter.ai/openrouter/free, https://openrouter.ai/collections/free-models/, and https://openrouter.ai/moonshotai/kimi-k3.1-pro

## Fail-closed activation

A credential is eligible only when all of the following are true:

1. Its exact Roboscopia Worker secret binding exists.
2. Its per-credential `ROBO_AI_ENABLE_*` flag is the literal string `"true"`.
3. The provider model has been checked and its `ROBO_AI_MODEL_VERIFIED_*` flag is the literal string `"true"`.
4. The exact provider/model free-use and data-handling terms have been checked and `ROBO_AI_FREE_CONFIRMED_*` is the literal string `"true"`.
5. The provider/model is explicitly eligible for free use in the registry.

All gates default to false. Credentials alone never activate a provider. Moonshot Kimi K3.1 Pro and Mistral Free-mode API calls remain blocked even if their enable flags are set.

## Quota and billing safety

- `paidUseAllowed` is always false in this registry.
- No paid model or paid fallback is permitted.
- If the free allocation is exhausted, the future router must pause/queue the task or return a partial result.
- NVIDIA's two key slots share one default quota group; Gemini's two key slots share one default quota group. Multiple keys must not be used to bypass provider/account-level limits.
- OpenRouter's free route must remain `openrouter/free`; never silently substitute a paid model.
- Provider limits, model availability, terms and billing state must be checked against current official provider documentation and the owner's account before enabling any slot.

## Security boundary

- Only secret binding names are present in source code. Secret values must be configured in the Roboscopia Worker environment and must never be committed to Git, placed in public JavaScript, returned by status endpoints or written to logs.
- Roboscopia bindings use the `ROBO_*` namespace and are separate from CEOAI.
- The inventory/status functions return only booleans, IDs, model metadata and secret binding names; they never return credential values.
- This module performs no network access, model execution, quota mutation, catalog mutation, evidence approval, rights decision or publication.

## Next integration steps

1. Confirm Gemini free-tier eligibility and current model-specific limits in the Roboscopia Google project.
2. Confirm NVIDIA's actual account-level free quota and any request restrictions.
3. Add bounded provider adapters for NVIDIA, Gemini and OpenRouter's free router.
4. Keep Moonshot Kimi K3.1 Pro and Mistral disabled unless the owner separately authorizes paid usage.
5. Connect adapters to the Roboscopia Worker using separate secrets and account-scoped quota storage.
6. Test real discovery/document-processing tasks with synthetic or explicitly approved non-sensitive input.
7. Keep AI outputs as unverified candidates; only the existing evidence, rights and unified publication gates can authorize publication.
