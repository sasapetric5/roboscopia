# Worker-native source discovery

The Worker-native discovery core lives in `adapters/worker-native-source-discovery.mjs`.
It has no Node.js imports and uses Web APIs available in Cloudflare Workers.

## Scope

- Requires the global registry policy to explicitly set both `networkAutomation` and `scraping` to true.
- Requires an exact canonical source record with reviewed primary-source authority and explicit `automatedAccessPermitted: true`.
- Fetches `robots.txt` first and fails closed if it is unavailable.
- Discovers same-official-host URLs from at most three sitemap files and bounded same-host HTML links.
- Enforces HTTPS, host equality, manual same-host redirects, bounded response sizes, request timeouts, page/depth limits and a bounded discovery queue.
- Records title, URL, capture SHA-256, byte size and timestamp only. Page bodies are not retained.
- Lists PDF URLs as candidates only. PDF download still requires document-scoped DOWNLOAD permission.
- Does not extract technical claims, grant PROCESS rights, verify facts, mutate canonical registries or publish content.

## Current registry state

The canonical evidence-document registry currently declares `networkAutomation: false` and `scraping: false`.
Its existing document entries do not provide the complete reviewed source-level automated-access grant required by this executor. Therefore the production registry blocks all network discovery before the first request. This is intentional; the test fixture's permissive registry is synthetic and does not grant real-world access.

Do not enable network automation by changing this policy alone. Each source must first have documented authority, reviewed automated-access permission, robots clearance, and any separate document-level DOWNLOAD or PROCESS permission required by the next operation.

## Verification

The focused test suite uses synthetic fetch responses. It covers denied global policy before network access, same-host sitemap/HTML discovery, PDF download blocking, robots rules, unavailable robots, cross-host redirects, oversized responses, invalid source authority and bounded work limits. It does not claim a live crawl or production activation.
