# Authorized Node PDF Intake Executor

## Execution boundary

`createAuthorizedPdfIntakeExecutor` is a Node-side execution entrypoint. It accepts one discovery candidate plus the canonical source and document registries, resolves the exact PDF handoff, and stops before any request unless the source, document, model, robots result, and explicit operation rights all pass.

When authorized, it delegates to the existing bounded PDF acquisition and evidence pipeline. That pipeline verifies HTTPS and same-delivery-host redirects, byte limits, PDF signature, actual SHA-256, and a separate `PROCESS` rights decision against the acquired bytes before invoking the injected parser. It then binds extracted candidates to the exact source, document, model, and content hash.

## Delivery host binding

Some manufacturers serve documents from a dedicated CDN or document library host. The canonical document registry therefore supports `deliveryHost`; acquisition is restricted to that exact host when present, otherwise `officialHost` is used. Redirects remain same-host only. This does not broaden the source's legal permission or imply access to any other host.

## Persistence and publication

The executor requires an injected `persistReport` callback. It passes only the compact evidence report and binding metadata, never the original PDF bytes. The callback's successful return is recorded as persistence success. The executor does not publish, mutate canonical catalog data, or factually approve extracted claims. All extracted values remain `BOUND_FOR_REVIEW` pending locator/value verification.

## Current operational status

This module is an executable Node integration boundary, not a deployed always-on worker or scheduler. No credentials, third-party grants, source registry flags, Cloudflare settings, R2 bucket, or production deployment are activated by this change. Existing canonical sources without verified rights evidence remain held. Synthetic tests prove the authorized path using injected fixtures only; they do not establish real-world permissions.