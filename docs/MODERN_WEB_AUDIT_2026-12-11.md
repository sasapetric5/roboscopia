# ROBOSCOPIA Modern Web Audit — 2026-12-11

## Scope and method

Read-only review of the current main source tree, index.html, knowledge-base.html, robot-profile.html, the SEO audit workflow, the catalog JSON, existing accessibility tests and release checklist.

This was a source/repository inspection. The Modern Web Guidance CLI was **not installed**, legacy-scan was **not run**, and no live browser, Lighthouse, screen-reader, or mobile-device session was available. Do not describe this as a completed runtime audit.

## Current verified baseline

- Latest checked main commit at audit time: 6203279ec82417ec35fed5a0401d9d37794bc62f (README CI-status correction; the audited application source is unchanged).
- GitHub Actions workflow #906 completed with success for parent commit b2273861978b07907badb661ab3384039e0fb416: https://github.com/sasapetric5/roboscopia/actions/runs/48854746053
- Static accessibility tests exist for the three primary HTML pages. They cover source-level requirements such as landmarks, skip links, focus visibility, reduced motion, labels and image alternatives. They do not prove real keyboard or screen-reader behavior.
- All three inspected pages include a viewport declaration, focus-visible styling and reduced-motion handling.
- The current data/robots.json contains 8 profiles and 60 specification claims. All 60 claims are source_linked_unverified; this is not claim-level evidence verification.
- The SEO audit workflow is manually triggered, read-only, bounded to 100 pages / depth 4 / concurrency 4, and currently permits only https://roboscopia.com and https://www.roboscopia.com as targets.

## Findings requiring follow-up

### 1. Preview indexing protection — platform default identified, live response still unverified

The repository root currently has no _headers, robots.txt, or sitemap.xml. The three primary HTML pages do not contain canonical or robots meta tags.

Cloudflare's current Pages documentation states that **preview deployments receive an `X-Robots-Tag: noindex` response header by default**. It distinguishes unique hash/branch preview URLs from the project hostname (for this project, `roboscopia-dpw.pages.dev`) and custom production domains. This means a custom Pages Function or global `_headers` rule is not justified merely to add preview noindex protection.

Official platform references:
- Preview deployments and default preview `X-Robots-Tag: noindex`: https://developers.cloudflare.com/pages/configuration/preview-deployments/
- Middleware behavior, if a future project-specific rule is genuinely needed: https://developers.cloudflare.com/pages/functions/middleware/

**Still required:** verify the actual response headers on one current unique preview URL and on both production hostnames (`roboscopia.com` and `roboscopia-dpw.pages.dev`). Expected result: preview has `X-Robots-Tag: noindex`; production does not inherit that directive. This requires a live HTTP-header check and confirmation of the current Pages deployment/branch configuration. No Cloudflare dashboard access or live header check was available during this repository-only pass.

Do not add a global `X-Robots-Tag: noindex` rule or a Pages Function until the live check demonstrates a real gap; either would add unnecessary risk and complexity.

### 2. Canonical URL strategy is not implemented

Canonical tags are absent from the three inspected pages. Before adding them, confirm the intended canonical URL for the knowledge-base page and the parameterized robot-profile page. Avoid pointing every page to the homepage or inventing a URL scheme.

### 3. Browser-level acceptance remains open

Run a real browser check for the three primary pages at narrow mobile and desktop widths. Verify keyboard-only navigation, language switching, catalog search/filter/compare, source-link behavior, console errors, failed network requests, and image loading. Add Lighthouse or equivalent results only after they have actually been collected.

### 4. README status was stale

The README still described the older 7-profile / 39-claim baseline and an obsolete CI run. It has been updated in the same change set to report 8 profiles, 60 claims, and the latest checked CI run. The claims remain explicitly unverified.

## Modern Web Guidance adoption policy

Project-level instructions are recorded in the root AGENTS.md:

- Baseline Widely available is the default for essential functionality.
- Newly available and Limited availability features require progressive enhancement and a usable fallback.
- No polyfill, runtime dependency, framework, or paid service is added without approval.
- Existing accessibility, evidence, media-rights, security and release gates remain in force.

The official Modern Web Guidance CLI and legacy-scan remain optional follow-up tools; neither was run during this audit.

## Release decision

**Not release-cleared by this audit.** CI is green, but preview noindex behavior, canonical strategy, live browser acceptance and Cloudflare production/preview settings remain unverified. No deployment, DNS, Cloudflare setting, catalog data, or production configuration was changed.
