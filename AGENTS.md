# ROBOSCOPIA agent and engineering instructions

## Browser compatibility policy

- Default to **Baseline Widely available** web platform features for functionality required to use the site.
- Baseline Newly available or Limited availability features may be used only as progressive enhancements with feature detection and a usable fallback.
- Do not make navigation, search, comparison, language switching, source access, or other essential workflows depend on a feature without a fallback.
- Prefer native HTML, CSS and browser APIs over adding libraries.
- Do not add polyfills, runtime packages, build tooling, frameworks, or external services without explicit owner approval.
- Preserve the current static-site architecture unless a separately approved change requires otherwise.

## Reliability, evidence and media

- Never invent robot/CNC specifications, sources, configurations, test results, rights, or deployment status.
- Keep source-linked claims marked unverified until the exact claim is checked against authoritative evidence with a usable document/page/section locator.
- Keep original values and units. Do not silently normalize conflicting manufacturer values or generations.
- Measurement comparisons require compatible units, measurement conditions and configuration context. Missing context is not proof of equivalence.
- Media discovery is not media permission. Do not publish third-party imagery, video or documents without recorded rights evidence.
- Do not bypass publication-readiness, evidence, or media-rights gates. No automatic factual approval or catalog mutation.

## Accessibility and performance

- Preserve semantic HTML, keyboard access, visible focus, useful alternative text, labels and reduced-motion support.
- Avoid layout shifts and prioritize only genuine above-the-fold/LCP assets.
- Test narrow viewports and keyboard interaction; static source assertions are not a substitute for browser testing.
- Keep enhancements responsive on mid-range Android devices and constrained networks.

## Security and external links

- External source links must be validated HTTPS URLs before rendering as anchors.
- Use safe link attributes for new-window navigation: rel=noopener noreferrer.
- Never place API keys, credentials, private tokens or secrets in public client-side files.
- Do not introduce remote scripts, analytics, or third-party runtime dependencies without approval.

## CI, release and infrastructure boundaries

- Run the focused tests and the complete repository CI workflow after code changes. Report the exact commit and workflow result.
- A successful CI run is not proof of browser acceptance, evidence verification, or deployment.
- Do not change DNS, Cloudflare settings, Workers, R2, billing, secrets, or production deployment settings without explicit owner approval.
- Production deployment is permitted only after the exact commit passes required checks, the release checklist is complete, and the owner’s conditional deployment approval remains applicable.
- Keep production deployment paused until these conditions are verifiably met.
- Do not use paid services or add infrastructure as a workaround for missing local tooling.
