"""Tests for short-lived HMAC-bound PROCESS capabilities passed through DeerFlow runtime context."""
import hashlib
import hmac
import json
import unittest
from types import SimpleNamespace

from roboscopia_parol6_tool import (
    IntakeRecord,
    Parol6ToolError,
    create_signed_process_assertion,
)


class SignedProcessCapabilityTests(unittest.TestCase):
    def setUp(self):
        self.secret = b"roboscopia-process-capability-test-secret"
        self.record = IntakeRecord(
            job_id="job-cap-1",
            source_id="source-cap-1",
            file_name="registered.pdf",
            document_id="document-cap-1",
            sha256="a" * 64,
            owner_user_id="owner-cap-1",
            process_permitted=True,
        )
        self.now = 1798050000
        self.thread_id = "parol6-" + "b" * 64
        self.payload = {
            "schemaVersion": "1.1.0",
            "operation": "PROCESS",
            "status": "APPROVED",
            "jobId": self.record.job_id,
            "sourceId": self.record.source_id,
            "documentId": self.record.document_id,
            "sha256": self.record.sha256,
            "ownerUserId": self.record.owner_user_id,
            "deerflowThreadId": self.thread_id,
            "decisionId": "parol6-" + "c" * 64,
            "evaluatedAt": self.now,
            "issuedAt": self.now,
            "expiresAt": self.now + 120,
        }

    def envelope(self, payload=None, secret=None):
        body = self.payload if payload is None else payload
        key = self.secret if secret is None else secret
        canonical = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        return {"payload": body, "signature": hmac.new(key, canonical, hashlib.sha256).hexdigest()}

    def runtime(self, payload=None, *, thread_id=None, secret=None):
        return SimpleNamespace(context={
            "thread_id": thread_id or self.thread_id,
            "roboscopia_process_capability": self.envelope(payload, secret),
        })

    def test_valid_live_process_capability_is_accepted(self):
        assertion = create_signed_process_assertion(
            capability_secret=self.secret, now=lambda: self.now
        )
        self.assertIs(assertion(self.record, self.runtime()), True)

    def test_wrong_secret_and_tampered_signature_are_rejected(self):
        assertion = create_signed_process_assertion(
            capability_secret=self.secret, now=lambda: self.now
        )
        with self.assertRaisesRegex(Parol6ToolError, "SIGNATURE_INVALID"):
            assertion(self.record, self.runtime(secret=b"wrong-process-capability-secret-32"))
        tampered = self.envelope()
        tampered["signature"] = "0" * 64
        runtime = SimpleNamespace(context={
            "thread_id": self.thread_id, "roboscopia_process_capability": tampered
        })
        with self.assertRaisesRegex(Parol6ToolError, "SIGNATURE_INVALID"):
            assertion(self.record, runtime)

    def test_expired_or_overlong_capability_is_rejected(self):
        assertion = create_signed_process_assertion(
            capability_secret=self.secret, now=lambda: self.now + 121
        )
        with self.assertRaisesRegex(Parol6ToolError, "CAPABILITY_EXPIRED"):
            assertion(self.record, self.runtime())
        too_long = {**self.payload, "expiresAt": self.now + 181}
        with self.assertRaisesRegex(Parol6ToolError, "CAPABILITY_EXPIRED"):
            create_signed_process_assertion(
                capability_secret=self.secret, now=lambda: self.now
            )(self.record, self.runtime(too_long))

    def test_identity_operation_and_thread_are_bound(self):
        assertion = create_signed_process_assertion(
            capability_secret=self.secret, now=lambda: self.now
        )
        for field, value in [
            ("jobId", "job-other"),
            ("sourceId", "source-other"),
            ("documentId", "document-other"),
            ("sha256", "d" * 64),
            ("ownerUserId", "owner-other"),
            ("operation", "DOWNLOAD"),
            ("status", "QUARANTINED"),
            ("deerflowThreadId", "parol6-" + "e" * 64),
        ]:
            with self.subTest(field=field):
                altered = {**self.payload, field: value}
                with self.assertRaisesRegex(Parol6ToolError, "IDENTITY_MISMATCH"):
                    assertion(self.record, self.runtime(altered))
        with self.assertRaisesRegex(Parol6ToolError, "IDENTITY_MISMATCH"):
            assertion(self.record, self.runtime(thread_id="different-thread"))

    def test_stale_evaluation_and_unknown_payload_fields_are_rejected(self):
        assertion = create_signed_process_assertion(
            capability_secret=self.secret, now=lambda: self.now + 61
        )
        with self.assertRaisesRegex(Parol6ToolError, "CAPABILITY_EXPIRED"):
            assertion(self.record, self.runtime())
        extra = {**self.payload, "host_path": "/etc/passwd"}
        with self.assertRaisesRegex(Parol6ToolError, "SCHEMA_INVALID"):
            create_signed_process_assertion(
                capability_secret=self.secret, now=lambda: self.now
            )(self.record, self.runtime(extra))


if __name__ == "__main__":
    unittest.main()
