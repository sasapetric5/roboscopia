# PDF Provider Attempt Ledger

The PDF intelligence fallback writes compact attempt receipts to a dedicated Durable Object named by PDF batch. This storage is independent from crawler job state and the daily provider quota ledger.

Each receipt binds the batch, document, source, SHA-256, attempt number, credential, provider family and quota group to the reservation result and a bounded outcome category. It deliberately excludes secrets, prompts, extracted PDF text and model output.

Writes are atomic and idempotent. Replaying the exact same attempt returns a duplicate receipt; reusing its identity with changed content is a conflict. The ledger accepts at most three attempts per batch and expires through the Durable Object alarm after the bounded retention period.

The live fallback coordinator requires an injected recorder. A persistence failure propagates and stops fallback; it is never treated as a successful audit. This change does not install credentials, make provider calls, activate live execution, publish candidates, or change production configuration.
