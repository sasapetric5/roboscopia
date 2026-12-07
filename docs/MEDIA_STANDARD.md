# ROBOSCOPIA Media Standard — Photographs, Angles, Video and Rights

Status: implementation standard; no media is approved by this document.
Applies to canonical Knowledge Base profiles. Marketplace listing media must use a separate policy and storage domain.

## 1. Core rules

- Never invent, synthesize, or substitute product imagery or demonstrations to make a profile look complete.
- A manufacturer or distributor URL is a source reference, not permission to reproduce or embed its media.
- Media with missing, unclear, expired, disputed, or unreviewed rights remains non-approved and must not be displayed as approved.
- Keep photographs, video records, source evidence, and rights-review metadata distinct.
- A media item may be approved automatically when its exact asset-level licence and all required conditions are machine-verifiably established for the intended operations; record the licence evidence, source URL, check timestamp, attribution and policy/version used. Human review is reserved for ambiguity, conflicts, exceptions, or signals the automated checks cannot resolve.
- Do not activate external scraping, media copying, paid storage, or deployment as part of this standard.

## 2. Operational rights policy — default acquisition path

Roboscopia prioritizes the broad ecosystem of openly licensed and public-domain sources, not only a fixed list of stock platforms. Search adapters may discover candidates across repositories, archives, institutions, research collections, creator portfolios and other accessible sources, subject to their terms, API rules and rate limits.

- **Category 1 — compatible permission:** CC0/public-domain material or another licence that permits every intended operation (including commercial display where applicable). Eligible for automated approval only after exact asset identity, licence version, rights scope and third-party-rights checks pass.
- **Category 2 — compatible permission with conditions:** licences such as CC BY where all required attribution and other conditions can be fulfilled. Eligible for automated approval when the system can reliably satisfy and record every condition. A source link alone is not sufficient attribution where the licence requires creator, title, licence and/or modification details.
- **Category 3 — individual permission required or unclear:** do not spend routine acquisition effort requesting one-off permissions while suitable Category 1 or 2 alternatives exist. Revisit only when no adequate open alternative exists and the asset has exceptional catalog value.
- **Category 4 — prohibited, incompatible or unproven:** do not publish or deliver as approved.

The rule applies independently to each photograph and each video. A licence must cover the actual intended uses (public display, commercial context, hosting/caching, cropping/resizing, thumbnails, deep-zoom derivatives, video embedding/hosting, etc.). A public URL or downloadable file is not a licence.

PDFs and technical documents follow a separate distinction: they may be used as evidence for extracting and verifying factual specifications when access and processing are lawful, but that does not grant permission to host or redistribute the PDF. Keep document acquisition/processing rights and public redistribution rights as separate fields and gates. Prefer official manufacturer manuals, catalogues, datasheets and technical specifications as evidence sources; publish only permitted factual data with provenance, not the document itself unless redistribution rights are established.

Do not limit discovery to the providers named in the source catalogue. Treat that catalogue as a starting inventory, not a closed allowlist. Automated discovery should seek relevant open sources broadly while respecting source terms, robots/API policies, access controls and rate limits. No bulk harvesting or copying entire provider libraries.

## 3. Photograph and angle taxonomy

Each photograph is one media record with a stable ID and a controlled view label:
- `hero`: principal manufacturer-approved product view.
- `front`, `rear`, `left`, `right`, `top`, `bottom`: orthogonal views where relevant.
- `isometric`: three-quarter view showing overall geometry.
- `detail`: close-up of a named component; include `detailSubject`.
- `in-use`: product shown in a real operating environment; describe context and avoid implying unverified capabilities.

Record model/variant applicability, caption/alt text, dimensions, format, source URL, canonical asset reference, creator/rights holder, acquisition method, and attribution requirements. Never infer the view label from a filename alone.

## 4. Video demonstration records

Videos live in a separate `videos[]` collection, never inside `media[]` or the photograph gallery. Each record should contain:
- stable `id`, `title`, `url`, `platform`, `durationSeconds`, `language`;
- `demonstrationType` (e.g. locomotion, manipulation, inspection, setup, maintenance);
- exact model and configuration applicability;
- publisher/creator and original publication date when verified;
- source reference, attribution/embedding conditions, and rights evidence;
- `rightsStatus` and review metadata.

Prefer a verified official source link. Embedding is a separate decision from linking and requires explicit permission or a documented licence that permits embedding. A video link is not proof that the demonstration depicts the exact model or variant.

## 5. Rights state machine

Allowed states:
- `not_reviewed`: default for new records.
- `permission_not_confirmed`: source known, reuse rights not established.
- `review_required`: evidence submitted but not yet reviewed.
- `approved`: after either deterministic automated verification of a compatible licence and all conditions, or documented human review for an exception; complete evidence is mandatory.
- `rejected`: evidence does not permit the intended use.
- `expired` / `revoked`: previously approved rights no longer valid.

An `approved` item must include `rightsEvidence.reference`, `rightsEvidence.checkedAt`, `rightsEvidence.basis` (exact licence identifier/version, public-domain basis, written permission reference, or documented ownership), the intended-use scope, and the attribution payload when required. Also record `verificationMethod` (`automated` or `human`) and verifier/reviewer identity where applicable. Missing evidence or an unmet licence condition means the item is not approved. The UI must fail closed.

## 6. OpenSeadragon / deep-zoom preparation

OpenSeadragon is reserved for genuinely high-resolution, rights-cleared photographs where zoom adds engineering value. The current gallery remains PhotoSwipe for ordinary approved images.

Preparation requirements:
- keep original master files immutable and preserve their checksums;
- generate tiled pyramids (e.g. DZI or IIIF) only from rights-cleared masters;
- store tile-manifest URL, tile format, dimensions, source master hash, and generator/version metadata;
- load the viewer lazily only when an approved deep-zoom manifest exists;
- retain a normal responsive image fallback for mobile, accessibility, and unsupported browsers;
- do not load OpenSeadragon from a third-party CDN at runtime; vendor and pin a reviewed release before enabling;
- validate tile path/origin, manifest dimensions, resource limits, and content type;
- do not generate or upload tile pyramids until storage, licensing, and cost are explicitly reviewed.

This phase documents the integration contract only. It does not add a viewer dependency or activate a tile service.

## 7. Display and approval gates

- The profile renderer may show only photographs whose rights state is `approved` and whose evidence reference and review timestamp are present.
- The same fail-closed gate applies independently to video entries.
- Video cards are rendered in a separate section/collection from photographs.
- Rights metadata is not inferred from source domain, HTTPS, public availability, or the presence of attribution.
- A profile with no approved media must say so plainly; empty states are preferable to misleading gallery content.

## 8. Review checklist

Before approval, verify: exact asset identity; exact model/variant where claimed; rights holder/creator where known; licence identifier and version; intended-use scope (display, commercial context, modification, derivative/tile, embedding/hosting); attribution text; territory/term/expiry; source evidence and check timestamp. Automated checks may approve routine, unambiguous Category 1/2 assets; escalate only ambiguous rights, conflicting metadata, uncertain authority, third-party rights concerns, or failed checks to human review. Re-check on licence/source changes, takedown requests, or revocation signals.
