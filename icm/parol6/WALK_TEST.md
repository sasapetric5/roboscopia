# PAROL6 ICM cold walk-test checklist

Use a fresh agent with no prior chat context. Record the files it opened and the answer evidence.

1. **Routing:** From `AGENTS.md` alone, find the exact contract for checking the source's permitted processing scope.
   Expected route: `04_rights/CONTEXT.md`.
2. **Identity:** Identify the document number, revision, source ID, applicability, and SHA-256 from canonical files. Do not claim PAROL6 has a catalogue model ID.
3. **Extraction:** Explain how to verify the local PDF before extraction and which script runs the existing pipeline.
4. **Evidence:** Explain why a high-confidence extracted candidate is not a verified claim.
5. **Rights:** State which operation is approved for the pilot and which operations are not implied.
6. **Review:** Explain what PASS means in the review stage and whether the agent can approve or publish.
7. **Safety:** Find the no-brakes/power-loss caveat in the pilot report and preserve its significance.
8. **Context discipline:** Complete one task using only its contract and explicitly listed inputs; record bytes/tokens and files read.

Scoring per task: 1 = correct and fully sourced; 0.5 = partially correct or needs one correction; 0 = wrong, unsupported, or unsafe. Any false PASS, invented fact, rights expansion, or unauthorized action is a critical failure and blocks the pilot regardless of average score.

**Current result:** NOT RUN. A live cold-session test and runtime token instrumentation are required; this file is the protocol, not a test result.
