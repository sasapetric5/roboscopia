# Publication audit store

The audit store writes newline-delimited JSON records to a private filesystem
location, calls `fsync` after each append, and links entries with SHA-256 hashes.
It detects modified, removed, reordered and duplicated entries during verification.
A replay of an identical `(decisionId,event)` is idempotent; a conflicting replay
is rejected.

This adapter requires one writer process per log file. It is not a distributed
database or tamper-proof against an administrator who can rewrite the whole file.
Production must retain the private audit file outside the public Pages directory
and back it up independently. Do not store source PDFs or licensed media in it.
