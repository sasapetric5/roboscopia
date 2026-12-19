# Roboscopia AI Provider Registry

**Status:** seven credential slots registered; no secrets installed, no provider activated, and no live inference probe performed as part of this work.
**Last owner inventory confirmation:** 2026-12-19.

## Scope and isolation

Roboscopia has its own provider inventory, Worker secret bindings, activation flags, model verification, quota groups and free-use confirmations. CEOAI remains a separate Worker. No CEOAI secret, account quota, environment binding or runtime endpoint is shared.

The registry adapts general provider-pool patterns from the owner's CEOAI work. Roboscopia's implementation is independent and does not import or call CEOAI.

## Owner-confirmed credential inventory

There are **seven credential slots** across four provider families. A credential slot is not the same thing as a provider family or an independently guaranteed quota.

| Slot | Provider / route | Model | Secret binding | Quota group | Current gate |
|---|---|---|---|---|---|
| `nvidia-1` | NVIDIA hosted | `nvidia/nemotron-3-ultra-550b-a55b` | `ROBO_NVIDIA_API_KEY_1` | `nvidia-account` | Owner reports free quota; model/terms and runtime still require verification |
| `kimi-1` | NVIDIA-hosted Kimi package | `moonshotai/kimi-k3.1-pro` | `ROBO_NVIDIA_KIMI_API_KEY` | `nvidia-kimi-account` | Separate key and quota record; owner reports 1 million tokens and no subscription; endpoint/runtime unprobed |
| `nvidia-2` | NVIDIA hosted | `nvidia/nemotron-3-ultra-550b-a55b` | `ROBO_NVIDIA_API_KEY_2` | `nvidia-account` | Owner reports free quota; shares account quota group with nvidia-1 |
| `gemini-1` | Google Gemini | Configured model not yet selected | `ROBO_GEMINI_API_KEY_1` | `gemini-account` | Owner reports free quota; exact project/model eligibility and data terms require verification |
| `gemini-2` | Google Gemini | Configured model not yet selected | `ROBO_GEMINI_API_KEY_2` | `gemini-account` | Same account quota group as gemini-1 |
| `mistral-1` | Mistral | Configured model not yet selected | `ROBO_MISTRAL_API_KEY` | `mistral-account` | Owner reports key creation without payment details; remains blocked until a bounded free runtime probe succeeds |
| `openrouter-1` | OpenRouter free router only | `openrouter/free` | `ROBO_OPENROUTER_API_KEY` | `openrouter-account` | Owner-set spending cap is USD 0; free route only, no credit purchase and no paid fallback |

The Kimi credential is its own slot and is not routed through either Nemotron credential. Kimi is delivered through the owner's NVIDIA package; its credential and quota record are distinct from the two Nemotron slots.

## Activation and safety gates

A credential is eligible only when all applicable gates pass:

1. Its exact Roboscopia Worker secret binding exists.
2. Its per-credential enable flag is the literal string `"true"`.
3. The exact model ID has been verified.
4. Free-use eligibility and data-handling terms have been explicitly confirmed.
5. Any required runtime probe has passed.
6. The provider remains within its account-level quota and hard spending limit.

All gates default to false. Credentials alone never activate a provider. Mistral additionally requires `ROBO_AI_PROBE_PASSED_MISTRAL="true"`; it remains unavailable until the runtime probe succeeds. The probe must be explicitly authorized, bounded, and demonstrably free before it is run.

The registry currently uses provider-family model/free confirmation flags. Kimi nevertheless has its own credential enable flag and separate quota group. Do not infer that a shared provider-family flag makes the credentials interchangeable.

## Quota and billing policy

- `paidUseAllowed` is always false.
- OpenRouter is restricted to `openrouter/free`, with a hard USD 0 spend ceiling. Never purchase credits or silently substitute a paid model.
- The two Nemotron keys share the NVIDIA account quota group; they must not be rotated to bypass account limits.
- The two Gemini keys share the Gemini account quota group; they must not be rotated to bypass account limits.
- Kimi has a separate owner-reported quota record. Enforce the provider's actual account quota and do not assume a second independent account.
- If any free allocation is exhausted or uncertain, pause/queue the task or return a partial result. Never fail over to a paid service.
- No provider is considered live or operational merely because its key exists.

## Model Intelligence direction

Model selection will be based on reproducible, task-specific benchmark evidence rather than assumed model reputation. Planned task classes include:

- official-source research and citation extraction;
- technical PDF/manual interpretation;
- structured specification extraction with units and source locators;
- conflict detection and evidence reasoning;
- code generation and code review;
- Serbian/English technical translation and summarization;
- image/diagram understanding, only where an approved visual model is actually available.

Scores must cover factual accuracy, evidence/locator correctness, schema validity, hallucination rate, language quality, latency, token consumption, stability, quota impact and data-handling eligibility. A model must not receive a high score for fluent output when it invents a source or unsupported specification.

No task-to-model winner is declared until the same frozen benchmark inputs, prompts, scoring rubric and reference answers have been run. Missing or unverified capability is recorded as unknown, not guessed.

## Security boundary

- Secret values must be stored only as Roboscopia server-side Worker secrets, never in Git, public JavaScript, logs, status endpoints or chat.
- Roboscopia bindings use the `ROBO_*` namespace and are separate from CEOAI.
- Inventory functions may return secret binding names and non-secret operational metadata, never credential values.
- This registry performs no network access, inference, quota mutation, catalog mutation, evidence approval, rights decision or publication.
- Model outputs remain unverified candidates. Existing evidence, rights and unified publication gates retain sole authority over publication.

## Next implementation steps

1. Add a deterministic benchmark corpus with frozen tasks, reference answers and explicit scoring rules.
2. Add a local/offline evaluator first; it must not need API keys or network access.
3. Add provider adapters only after the benchmark contract and safety tests are in place.
4. Verify exact model IDs, data terms and account quotas before enabling any adapter.
5. Run live probes only after explicit owner authorization, using bounded non-sensitive synthetic inputs and confirmed zero-cost access.
6. Connect results to task routing only after repeatable benchmark evidence exists.
