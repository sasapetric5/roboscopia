# Media Governance Pipeline

Status: initial deterministic integration of the Media Asset Registry and Rights & Media Validation Engine. This is a pure orchestration layer; it does not perform acquisition or publication.

## Flow

1. Discovery adapters return candidates only. Candidates are not complete asset records.
2. A caller must lawfully obtain the media bytes and independently calculate the SHA-256 content hash before registration.
3. `registerMediaAsset` creates a separate quarantined record for each exact source/type/URL/hash identity.
4. `evaluateAndRecordMediaRights` loads that registered identity, checks the canonical source ID, and invokes the Rights & Media Validation Engine for one requested operation.
5. The resulting operation-specific decision is linked to the asset in the append-only registry using a content-addressed decision reference. Retrying the same decision snapshot is idempotent: the original event is returned and no duplicate audit event is appended; conflicting reuse of a decision reference is rejected.
6. Missing or incomplete evidence remains quarantined. The registry never sets publication eligibility to true.

## Important boundaries

- A candidate licence label from Openverse or Wikimedia Commons is not itself reviewed rights evidence.
- No downloading or storage is performed by this module.
- Each operation (for example DISPLAY, EMBED, DOWNLOAD, STORE or COMMERCIAL_USE) is evaluated separately.
- Video EMBED permission does not authorize DOWNLOAD.
- The decision reference is a SHA-256 content identifier for the decision snapshot. It protects integrity when the snapshot is retained separately; it is not a digital signature and does not independently authenticate reviewer identity.
- Rights decisions preserve the asserted reviewer identifier and normalized review timestamp in the append-only ledger. This improves traceability but does not prove that the named person controlled the account; authenticated reviewer identity requires a separate trusted identity/signature mechanism.
- No automatic publication, canonical catalog mutation, or deployment is enabled.

- A permission for an individual operation does not automatically authorize the same asset in a commercial context. When the caller marks `context.commercialContext: true`, the evidence must also explicitly set `commercialUseAllowed: true`.
- Rights are scoped to the exact asset ID, media type, URL and SHA-256 hash. A changed URL or hash requires fresh asset-bound evidence and a new decision.
- Operation permissions are independent: DISPLAY, DOWNLOAD and PROCESS do not imply one another. A verified negative permission prohibits only the operation it names.
- Supplied `validFrom` and `validUntil` boundaries must be valid timestamps; malformed or empty supplied values and reversed intervals fail closed into quarantine.

## API

`evaluateAndRecordMediaRights({ registry, assetId, source, rightsEvidence, operation, context, now })`

Returns the updated registry, the evaluated decision, a content-addressed decision reference and a read-only asset snapshot.

## Verification

`node --test tests/media-governance-pipeline.test.mjs`

## Media type continuity

- Current Openverse and Wikimedia Commons discovery adapters search image endpoints and therefore emit candidates with the explicit `IMAGE` media type.
- The human review queue validates and preserves `TEXT`, `IMAGE` or `VIDEO`; missing or unsupported media types are rejected instead of inferred.
- When video or text discovery providers are added, they must emit their own explicit media type and pass through the same asset-scoped rights workflow. A media type from one candidate never authorizes another candidate.
