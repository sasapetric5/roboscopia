# Roboscopia non-functional requirements gate

The Data Quality workflow runs `node scripts/check-nfr.mjs` before the full test suite.

The gate currently checks:
- HTML language, title, viewport, main landmark and exactly one H1.
- Alternative text for image elements.
- Accessible names for input, select and textarea controls.
- Keyboard-accessible handling for inline click handlers on non-interactive elements.
- A 100 KiB combined local JavaScript/CSS budget per HTML page.
- A 150 KiB limit for JSON index files and a 1 MiB limit for individual data JSON files.

The checker is deliberately fail-closed: new findings fail CI. It does not rewrite source files or update an allowlist automatically.

A passing automated scan is not a substitute for manual keyboard, screen-reader, contrast and mobile testing. It does not grant publication readiness or approve factual claims, source rights, media rights, or catalogue changes.

Run locally:

```bash
node scripts/check-nfr.mjs
```

No production deployment, Cloudflare resource provisioning, paid service, or R2 activation is performed by this gate.
