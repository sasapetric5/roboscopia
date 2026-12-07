# Media Asset Registry

Status: implemented as an append-only, hash-chained ledger foundation. No production acquisition, rights approval, catalog mutation or publication is enabled.

## Identity model

Each registered asset is independent and bound to:

- canonical source ID and optional source-document ID;
- media type: TEXT, IMAGE or VIDEO;
- exact HTTPS asset URL;
- SHA-256 digest of the asset bytes.

The registry requires a content hash at registration. A discovery result without a locally obtained, verified hash remains a discovery candidate and must not be promoted into this registry as a fully identified asset. This is deliberate: a URL alone does not prove that the bytes have not changed.

The asset ID is deterministic for the source, media type, URL and content hash. Two assets on the same page remain separate records when their media type, URL or content hash differs.

## Append-only audit model

The initial event types are:

- `ASSET_REGISTERED`: records exact identity and starts in `QUARANTINED`;
- `RIGHTS_DECISION_LINKED`: links a separately evaluated rights decision to that exact asset.

Every event has a sequence number, previous-event hash and SHA-256 event hash. Validation also checks each asset's decision-reference chain: the first decision must point to null and every later decision must point to the immediately preceding decision for that same asset. Duplicate or missing decision references are rejected. Replaying the same decision reference with the same decision snapshot is idempotent and returns the original event without appending a duplicate; reusing that reference for a conflicting snapshot is rejected. The registry computes a canonical SHA-256 digest over the complete decision object (including conditions, permissions and evidence fields), stores it as `decisionSnapshotHash`, and compares that digest on retry. When a decision reference uses the `sha256:` form, validation also checks that it binds to the stored snapshot digest. A lost response followed by a retry against the persisted registry therefore returns the original event without duplicating audit history. This digest detects content changes but is not a digital signature and does not authenticate the reviewer or source. Non-quarantined decisions must retain a non-empty reviewer identity and valid review timestamp. Event IDs must be unique, event timestamps must be valid and non-decreasing in ledger order, and append operations reject duplicate IDs or backdated events before they can enter the ledger. The registered asset ID is recomputed from its source/type/URL/content hash. Validation detects event edits, forged asset identity, backdated events, broken ordering, broken decision links, duplicate registrations and decisions that precede registration. The module returns new registry values rather than mutating existing events.

## Rights boundary

The registry stores the state and reference of a rights decision; it does not decide whether a licence is valid. A linked decision must identify the exact asset and media type, match its status, include a policy version and explicitly set `catalogMutationAllowed: false`.

Missing rights evidence leaves an asset quarantined. A registry entry is never publication authorization. Publication and catalog integration remain separate, later gates.

## API

- `createMediaAssetRegistry()`
- `registerMediaAsset(registry, input)`
- `appendMediaAssetRightsDecision(registry, input)`
- `getMediaAsset(registry, assetId)`
- `validateMediaAssetRegistry(registry)`

## Tests

Run: `node --test tests/media-asset-registry.test.mjs`
