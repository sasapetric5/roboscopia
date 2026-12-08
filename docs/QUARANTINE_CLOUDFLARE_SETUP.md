# Cloudflare owner quarantine panel

## Architecture

- `/owner/quarantine` is served by the Roboscopia Worker and protected by Cloudflare Access.
- `/owner/api/quarantine` validates the Cloudflare Access JWT again at the Worker, checks the exact owner email, and never trusts browser-supplied owner identity.
- `RoboscopiaQuarantineStoreDO` is a separate SQLite-backed Durable Object. It does not reuse `RoboscopiaSpiderLedgerDO`.
- Events are append-only and SHA-256 hash chained. The panel only displays unresolved candidates with `releaseEligible=true`, `quarantineClass=reviewable`, and both `publication_rights` and `media_rights` passed.
- Owner actions are limited to recheck request, keep quarantined, or reject. No owner action approves publication or changes the catalog.
- `/_internal/quarantine` accepts candidate events only with a timestamped HMAC-SHA256 signature. The signing secret is never stored in the repository.

## Free-plan support

Cloudflare documents SQLite-backed Durable Objects on Workers Free, with daily request, compute and SQL quotas. Cloudflare Access offers a free tier for teams below 50 users. Do not upgrade to Workers Paid for this panel unless Cloudflare later confirms a feature or quota requirement that makes it necessary.

## Required Cloudflare configuration

The non-secret Access settings are defined in `wrangler.toml` and match the current Cloudflare Access application:

- `ACCESS_ISSUER`: `https://bitter-morning-6638.cloudflareaccess.com`.
- `ACCESS_AUD`: `896fa5e43f5203df3808dd5ba11f02e2295694a463cec56d7bc2a71239067e26`.
- `OWNER_EMAILS`: exactly `skoksap5@gmail.com`.

Set only `QUARANTINE_INGEST_SECRET` as a Worker secret (at least 32 random characters); never commit it to Git. The matching producer-side `ROBO_QUARANTINE_INGEST_SECRET` must be configured separately and kept out of the repository.

The Worker is attached to the dedicated Custom Domain `quarantine.roboscopia.com`, which Cloudflare provisions with DNS and TLS. The existing root-domain route `roboscopia.com/_internal/quarantine` remains the HMAC-protected ingest endpoint.

The Cloudflare Access Self-hosted application must protect `quarantine.roboscopia.com` and its Allow policy must contain exactly the single email identity `skoksap5@gmail.com`. Do not allow all authenticated users or broad email domains. Keep the internal ingest endpoint outside the Access application; it is protected by HMAC and timestamp replay checks.

## Pipeline sync

The Node runtime automatically enables remote sync only when `ROBO_QUARANTINE_INGEST_SECRET` exists in its process environment. Optional `ROBO_QUARANTINE_INGEST_URL` overrides the endpoint. The local private audit log remains authoritative if remote sync fails; the returned `remoteSync` status makes that failure explicit.

The owner panel currently records a recheck request in the immutable event log. Actual automated recheck execution remains marked `not_connected` until the recheck processor is wired to consume those requests. Do not present a request as executed.

## Deployment gate

Do not deploy until all of the following are true:

1. CI passes the Worker, auth, policy, Durable Object and existing full-suite tests.
2. The Access application and exact owner-email Allow policy are configured.
3. Worker variables and the HMAC secret are set.
4. The Worker route is verified not to affect the public Pages site outside the two reserved paths.
5. Unauthenticated access returns 401/Access challenge; authenticated non-owner access is denied; owner access works.
6. The Durable Object hash chain, duplicate handling and no-publication invariants pass integration tests.

Cloudflare Pages automatic deployment is independent and must remain disabled.
