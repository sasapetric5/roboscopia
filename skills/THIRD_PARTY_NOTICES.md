# Third-party notices for Roboscopia engineering skills

This file records upstream sources for the quarantined Roboscopia Engineering Harness skill. The skill is an independently authored adaptation of general workflow ideas; it does not vendor upstream source files.

## MIT-licensed inspirations

### gstack
- Project: https://github.com/garrytan/gstack
- Pinned upstream commit reviewed: ae125f22caad46c8313a9f9857efa0bcf2f90f80
- License: MIT
- Copyright: Copyright (c) 2026 Garry Tan
- Reused ideas: role-separated review, browser QA, security review, and release evidence.

### pstack
- Project: https://github.com/cursor/plugins/tree/main/pstack
- Pinned upstream commit reviewed: 37a77f767cd0a409a746e00bff005f6a9166d218
- License: MIT
- Copyright: Copyright (c) 2026 Lauren Tan
- Reused ideas: architecture-first planning, bounded delegation, sequence-verifiable units, idempotency, and behavior-focused tests.

### Matt Pocock Skills
- Project: https://github.com/mattpocock/skills
- Pinned upstream commit reviewed: 6634aff3416b6cd9cc6ac825ab68349096ff35eb
- License: MIT
- Copyright: Copyright (c) 2026 Matt Pocock
- Reused ideas: requirements clarification, domain modeling, debugging discipline, TDD, and codebase architecture review.

MIT license texts:
- gstack: https://github.com/garrytan/gstack/blob/main/LICENSE
- pstack: https://github.com/cursor/plugins/blob/main/pstack/LICENSE
- Matt Pocock Skills: https://github.com/mattpocock/skills/blob/main/LICENSE

No substantial upstream code or skill text is copied into this adaptation. The upstream MIT notices are recorded here for provenance and future review.

## Andrej Karpathy — LLM Wiki pattern
- Original idea reference: https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f
- This is an idea/pattern reference, not a fourth GitHub repository with a verified software license.
- Reused idea: immutable raw sources with an incrementally maintained, interlinked Markdown knowledge layer that records synthesis, links, and contradictions.
- The Roboscopia workflow text is independently authored. No Karpathy code is vendored, and no software license is inferred from the gist.

## Import and activation boundary

- This is a procedural adaptation only; it does not install upstream packages or run upstream installers.
- No upstream runtime, plugin marketplace, model provider, API, or hosted service is added.
- The skill remains quarantined and disabled. Activation requires a separate reviewed change.
- Before any future direct code import, pin the exact source commit, retain the complete applicable license and notices, inspect transitive dependencies, and add isolated tests.
