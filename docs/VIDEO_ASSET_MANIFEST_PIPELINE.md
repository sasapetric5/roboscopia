# Video asset manifest pipeline

This phase adds a fail-closed manifest builder around the existing `evaluateVideoPublicationScope` policy. It is the local asset identity and rights-manifest stage, not a downloader, transcoder, storage service or publisher.

## Input contract

The caller supplies:
- the exact canonical source and video document;
- already acquired local bytes as a `Buffer` or `Uint8Array`;
- a declared MIME type and registered SHA-256 that match those bytes;
- a non-empty, explicit list of requested operations;
- operation-specific contexts required by the existing video policy;
- a stable asset-scoped `rightsEvidence.decisionRef`.

The pipeline checks the source/document IDs, byte length (12 bytes to 512 MiB), SHA-256 and container signature for MP4/QuickTime or WebM. This is a container-signature check, not a complete media decoder or malware scan. The existing video publication policy still requires its matching security review, rights-holder authority, third-party clearance, audio assessment where applicable, and underlying licence permissions.

## Independent operation decisions

Supported operations are exported from the canonical video publication policy:
- `video_embed`
- `video_download`
- `video_upload`
- `video_republish`
- `video_edit`
- `video_monetize`

Each operation is evaluated separately. An allowed display operation is not invalidated merely because an unrelated edit or monetization operation is blocked. Mixed results are reported as `PARTIALLY_ELIGIBLE`; each operation keeps its own status, reason codes and conditions.

The manifest produces a Visual Intelligence Engine video asset only with the exact source ID, byte hash, MIME type and rights decision reference. Its `PUBLIC_DISPLAY` permission is true only when a requested operation independently passes the video policy with a PUBLIC_DISPLAY dependency.

## Side-effect and rights boundary

This adapter:
- does not fetch or download media;
- does not write files or activate storage;
- does not transcode, create thumbnails or extract audio;
- does not upload, embed, publish or mutate the catalog;
- never treats a public URL as permission;
- never merges `DOWNLOAD`, `PROCESS`, `REDISTRIBUTE` or `PUBLIC_DISPLAY`.

The manifest includes the exact content SHA-256, operation outcomes, policy conditions, source and asset identity, rights decision reference, and its own SHA-256. The original bytes are not copied into the manifest.

## Next stage

A separate, later processing stage may add codec probing, thumbnails or transcoding only when the exact asset has the required operation-specific rights (especially `PROCESS`) and a reviewed local toolchain. Hosting/storage and production playback remain separate decisions. Cloudflare R2 is not enabled by this change.
