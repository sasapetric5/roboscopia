# Roboscopia Knowledge Wiki

## Purpose
The Knowledge Wiki is a repository-native, version-controlled Markdown knowledge layer for durable technical notes, source records, acquired documents, claims, decisions and model context. It complements canonical catalog data; it does not replace it.

## Record contract
Each Markdown record carries structured frontmatter with:
- \`id\`: stable unique identifier (never derived from a title after creation).
- \`title\`, \`kind\`: title and one of \`source\`, \`document\`, \`claim\`, \`decision\`, \`model\`, \`note\`.
- \`entityRefs\`, \`sourceRefs\`, \`evidenceRefs\`, \`links\`: stable references.
- \`claimStatus\`: \`unknown\`, \`unverified\`, \`verified\`, \`conflicted\`, or \`not_applicable\`.
- \`rights\`: independent \`process\`, \`download\`, and \`publicDisplay\` states (\`unknown\`, \`allowed\`, \`denied\`) plus \`evidenceRefs\`.
- \`document\`: optional version, SHA-256, capture timestamp and acquisition timestamp. Unknown timestamps stay null; never infer one from another.
- \`createdAt\`, \`updatedAt\`, optional \`lastVerifiedAt\`, and Markdown \`body\`.

The executable contract is implemented by \`knowledge/wiki-index.mjs\`. It accepts parsed records; a future parser must be separately tested before it is trusted.

## Links and freshness
- Use \`[[stable-id]]\` or \`[[stable-id|label]]\` for internal links.
- The deterministic index resolves links and backlinks and reports unresolved references.
- Source, document and claim records without a verification date are marked \`verification_date_unknown\`.
- Records outside the configured freshness window are marked \`stale\`.
- Indexing is read-only: it does not rewrite metadata, fetch newer documents or silently repair broken links.

## Non-negotiable boundaries
- A Wiki entry is not a canonical catalog record.
- A URL or document reference is not proof that a technical claim is correct.
- \`verified\` requires source and evidence references; the index validates metadata shape, not truth.
- Rights scopes remain independent. \`PUBLIC_DISPLAY=allowed\` requires explicit rights evidence references, but this module does not adjudicate rights.
- Processing, extraction, linking or indexing never grants publication permission.
- Every index entry has \`publicationEligible: false\`; the independent Publication Gate remains authoritative.
- Unknown, malformed, conflicting or incomplete states fail closed.
- No hosted database, paid API, new backend, Cloudflare/R2 resource or production deployment is introduced.

## Current scope and limitations
This phase adds the validation/indexing core, tests and operating contract. It does not yet include a filesystem crawler, Markdown frontmatter parser, automatic source discovery, LLM summarizer, editor UI or autonomous publication. Those capabilities need separate reviews.
