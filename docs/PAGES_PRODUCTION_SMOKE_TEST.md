# Cloudflare Pages production route smoke test

The scheduled GitHub Actions workflow `.github/workflows/pages-production-smoke.yml`
checks every tracked `*.html` file in `main` against both production hostnames:

- `https://roboscopia.com`
- `https://roboscopia-dpw.pages.dev`

For each page it compares the live response title with the title in the corresponding
tracked source file. This catches missing routes, stale deployments and catch-all
homepage responses that return HTTP 200 but serve the wrong page.

The workflow runs every six hours and can also be started manually with
`workflow_dispatch`. It is a read-only monitor: it does not deploy, modify Cloudflare
settings, change DNS, or alter Worker routes.

A passing check confirms route/title parity only. It does not prove browser interaction,
accessibility, source verification, media rights, or successful operation of every
JavaScript feature.
