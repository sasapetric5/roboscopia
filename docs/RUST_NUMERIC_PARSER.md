# Rust numeric parser pilot

This module is an isolated, opt-in batch parser. It does not alter the extraction or matching APIs and is not authoritative for catalog ingestion.

## Locale policy

- English locales use decimal dot and comma grouping.
- Serbian, German and the explicitly listed comma-decimal locales use decimal comma and dot grouping.
- Missing or unsupported locale returns `ambiguous`; it is never guessed.
- Invalid grouping and malformed numbers return `invalid`.
- The raw input is preserved in every result.

The locale must describe the document's numeric conventions, not the manufacturer's country. Until the evidence registry supplies a trusted document locale, the extractor must not pass a guessed locale.

## Execution

```sh
cargo test --manifest-path rust/numeric-parser/Cargo.toml
cargo build --release --manifest-path rust/numeric-parser/Cargo.toml
node --test tests/rust-numeric-parser-adapter.test.mjs
node scripts/benchmark-rust-numeric-parser.mjs
```

The Node adapter sends a complete array in one process invocation. If the binary is missing or fails, it returns the JavaScript fallback result and identifies the fallback engine. The benchmark fails unless the Rust binary actually ran and matched the fallback for every input.

## Promotion gate

This pilot must remain isolated until CI proves Rust tests, adapter fallback tests, existing Extraction/Matching regressions, locale parity and an end-to-end batch benchmark. No production parser replacement, automatic verification approval or catalog mutation is enabled by this module.
