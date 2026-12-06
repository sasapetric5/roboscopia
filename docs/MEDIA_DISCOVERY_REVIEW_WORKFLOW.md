# Media Discovery → Human Review Workflow

Status: deterministic orchestration of existing discovery adapters and the non-persistent human review queue.

## Flow

1. Call the Openverse and Wikimedia Commons adapters separately (or use `searchMediaSources`).
2. Pass their provider result objects to `createMediaDiscoveryReviewWorkflow`.
3. The workflow combines candidate metadata into a model-scoped review queue.
4. A human reviewer follows the original asset page and independently checks rightsholder authority, licence scope, intended commercial context, storage/transformation, attribution and third-party rights.
5. A structurally complete human review record is still not the Rights Engine's operation-specific permission evidence. The two records must not be conflated.
6. Only after lawful acquisition and independent content hashing may an exact media asset be registered and evaluated by the Media Governance Pipeline.

## Safety boundaries

- Discovery metadata is untrusted candidate data, not a grant of rights.
- The workflow does not download, process, store or display candidate media.
- Missing metadata is not silently discarded; malformed provider results fail explicitly.
- Duplicate candidate IDs are rejected.
- Each candidate's provider identity must match the enclosing provider result; mismatches fail closed.
- All items remain `review_required`; `publicationEligible` and `catalogMutationAllowed` remain false.
- No automatic approval, catalog mutation, or deployment occurs.

## API

`createMediaDiscoveryReviewWorkflow({ modelId, discoveryResults, createdAt })`

## Verification

`node --test tests/media-discovery-review-workflow.test.mjs tests/media-governance-end-to-end.test.mjs`

The end-to-end integration test uses mocked provider responses and fixture bytes. It verifies the boundary between a human review record and separate operation-specific Rights Engine evidence, then checks exact asset registration and the append-only decision ledger. It does not perform network media downloads or authorize production acquisition.
