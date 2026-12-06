# Media Rights Validation Policy

Policy implementation: `scripts/rights-media-validation-engine.mjs`

## Decision model

Every decision is scoped to one registered media asset, its canonical source, media type, exact HTTPS asset URL, SHA-256 content hash, and a separately identified rights-evidence record. Rights evidence must include its own URL and hash, locator, evidence kind, reviewer, review timestamp, and documented decision basis.

A source being verified, a URL being reachable, a provider licence label, a human discovery review, or a successful image/video match is not itself a grant of rights.

## Fail-closed rules

- Missing, ambiguous, mismatched, expired, revoked, or unverified rights evidence results in `QUARANTINED`.
- A verified, explicit prohibition for the requested operation results in `PROHIBITED`.
- A positive operation permission is accepted only when `decisionVerified === true`.
- Permissions are operation-specific. Display, embed, download, processing, storage, redistribution, derivatives, and commercial use are not interchangeable.
- Commercial context requires a separate explicit commercial-use grant.
- Attribution requirements must be supplied and remain attached to the published use.
- Crops, thumbnails, previews, edits, and other transformed media must be marked as derivative use and pass the derivative gate; a display grant alone is insufficient.
- When ShareAlike applies to a derivative, the compatible licence condition must be explicitly preserved.
- Video embedding terms and video download authorization are checked separately.
- Full-text republication requires a separate review; permission to extract facts or quote does not authorize republication of the full text.

## Operational boundaries

The validator does not fetch or download media, infer a licence, create a rights grant, change canonical catalog data, approve publication, or mark an asset publication-eligible. Discovery candidates remain in human review. Registered assets start in quarantine. A rights decision is an auditable triage result, not publication approval.

Unknown rights remain unknown. No source link, provider metadata, crawler result, robots policy, or AI classification can substitute for asset-scoped permission evidence.
