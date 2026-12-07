# Automated factual verification and rights publication gates

Roboscopia uses two independent decisions.

1. **Factual Verification Engine** evaluates source identity, document integrity, provenance, atomization, locator coverage, quote validity, value/unit matching and qualifier validation. Missing checks remain in automated remediation. Only unresolved conflicts, ambiguity or exhausted remediation require human review. The engine never edits catalogue records.
2. **Rights Publication Gate** evaluates the right to reuse each exact asset. Verified facts may be published as structured factual data with provenance, while a canonical HTTPS source link is not treated as permission to copy the PDF. Hosted document copies, images and videos require explicit, document/asset-scoped rights evidence and the corresponding operation grant.

## Safety rules

- Manufacturer-primary status supports source authority, not automatic permission to reproduce its documents or media.
- An external link must match the canonical document URL and is marked copied=false.
- Document copies require REDISTRIBUTE; images/videos require PUBLIC_DISPLAY permission under the existing strict Rights Decision Engine.
- Unknown, incomplete, mismatched, expired or revoked rights fail closed.
- Conditional or restricted grants are not auto-publishable; they are blocked until a separate auditable workflow explicitly clears and preserves every obligation. This gate does not itself publish anything.
- Both modules are pure/read-only: publicationActionPerformed and catalogMutationAllowed remain false.

The rights gate evaluates reuse of source assets only; it does not itself grant copyright permission for structured factual claims. A zero-asset result must not be interpreted as permission to reproduce the source document.\n\n## Test

Run: node --test tests/automated-publication-gates.test.mjs

These deterministic policy gates are not legal advice or a substitute for reviewing a specific license, contract, database right, trademark, privacy or takedown request.
