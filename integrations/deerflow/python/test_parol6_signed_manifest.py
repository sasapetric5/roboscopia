"""Tests for HMAC-authenticated, private PAROL6 job manifests."""
import hashlib
import hmac
import json
import os
import tempfile
import unittest
from pathlib import Path

from roboscopia_parol6_tool import Parol6ToolError, create_signed_job_resolver


class SignedManifestResolverTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "intake"
        self.root.mkdir(mode=0o700)
        self.root.chmod(0o700)
        self.job = self.root / "job-7"
        self.job.mkdir(mode=0o700)
        self.job.chmod(0o700)
        self.secret = b"test-only-secret-material-32-bytes-minimum"
        self.payload = {
            "schemaVersion": "2.1.0",
            "jobId": "job-7",
            "sourceId": "source-7",
            "documentId": "document-7",
            "fileName": "parol6.pdf",
            "sha256": "a" * 64,
            "ownerUserId": "owner-7",
            "processAuthorization": {
                "operation": "PROCESS",
                "status": "APPROVED",
                "decisionId": "grant-7",
                "evaluatedAt": 1798050000,
            },
        }

    def tearDown(self):
        self.temp.cleanup()

    def write_manifest(self, payload=None, *, signature_override=None):
        body = self.payload if payload is None else payload
        canonical = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
        signature = hmac.new(self.secret, canonical, hashlib.sha256).hexdigest()
        if signature_override is not None:
            signature = signature_override
        path = self.job / "job-manifest.json"
        path.write_text(json.dumps({"payload": body, "signature": signature}), encoding="utf-8")
        path.chmod(0o600)

    def test_resolves_only_signed_manifest_for_exact_job(self):
        self.write_manifest()
        resolver = create_signed_job_resolver(intake_root=str(self.root), manifest_secret=self.secret)
        record = resolver("job-7")
        self.assertEqual(record.job_id, "job-7")
        self.assertEqual(record.source_id, "source-7")
        self.assertEqual(record.document_id, "document-7")
        self.assertEqual(record.file_name, "parol6.pdf")
        self.assertTrue(record.process_permitted)

    def test_tampered_manifest_signature_fails_closed(self):
        self.write_manifest(signature_override="0" * 64)
        resolver = create_signed_job_resolver(intake_root=str(self.root), manifest_secret=self.secret)
        with self.assertRaisesRegex(Parol6ToolError, "SIGNATURE_INVALID"):
            resolver("job-7")

    def test_non_process_manifest_is_rejected(self):
        payload = {**self.payload, "processAuthorization": {
            **self.payload["processAuthorization"], "operation": "DOWNLOAD"
        }}
        self.write_manifest(payload)
        resolver = create_signed_job_resolver(intake_root=str(self.root), manifest_secret=self.secret)
        with self.assertRaisesRegex(Parol6ToolError, "PROCESS_AUTHORIZATION_MISSING"):
            resolver("job-7")

    def test_manifest_secret_must_be_strong(self):
        with self.assertRaisesRegex(ValueError, "AT_LEAST_32_BYTES"):
            create_signed_job_resolver(intake_root=str(self.root), manifest_secret=b"short")

    def test_wrong_job_id_cannot_read_another_manifest(self):
        self.write_manifest()
        resolver = create_signed_job_resolver(intake_root=str(self.root), manifest_secret=self.secret)
        with self.assertRaisesRegex(Parol6ToolError, "INVALID_PAROL6_JOB_ID"):
            resolver("../job-7")


if __name__ == "__main__":
    unittest.main()
