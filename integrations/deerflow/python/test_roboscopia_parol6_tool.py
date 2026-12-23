"""Unit tests for the pure PAROL6 intake and output-contract helpers."""
import hashlib
import hmac
import json
import os
import tempfile
import unittest
from pathlib import Path

from roboscopia_parol6_tool import (
    IntakeRecord,
    create_signed_job_resolver,
    Parol6ToolError,
    _number_pages,
    _parse_exit_marker,
    _read_private_pdf,
    STATUS_MARKER,
)


class Parol6ToolContractTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "intake"
        self.root.mkdir(mode=0o700)
        os.chmod(self.root, 0o700)
        self.job = self.root / "job-123"
        self.job.mkdir(mode=0o700)
        os.chmod(self.job, 0o700)
        self.pdf = b"%PDF-1.7\nPAROL6 fixture bytes"
        self.file = self.job / "registered.pdf"
        self.file.write_bytes(self.pdf)
        os.chmod(self.file, 0o600)
        self.record = IntakeRecord(
            job_id="job-123",
            source_id="parol6-source",
            file_name="registered.pdf",
            document_id="parol6-doc",
            sha256=hashlib.sha256(self.pdf).hexdigest(),
            owner_user_id="roboscopia-owner-7",
            process_permitted=True,
        )

    def tearDown(self):
        self.temp.cleanup()

    def _write_manifest(self, *, status="APPROVED", signature_secret=b"m" * 32):
        payload = {
            "schemaVersion": "2.1.0",
            "jobId": "job-123",
            "sourceId": "parol6-source",
            "documentId": "parol6-doc",
            "fileName": "registered.pdf",
            "sha256": hashlib.sha256(self.pdf).hexdigest(),
            "ownerUserId": "roboscopia-owner-7",
            "processAuthorization": {
                "operation": "PROCESS",
                "status": status,
                "decisionId": "grant-123",
                "evaluatedAt": 1798041600,
            },
        }
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        signature = hmac.new(signature_secret, canonical, hashlib.sha256).hexdigest()
        manifest = self.job / "job-manifest.json"
        manifest.write_text(json.dumps({"payload": payload, "signature": signature}), encoding="utf-8")
        os.chmod(manifest, 0o600)
        return signature_secret

    def test_signed_manifest_resolves_approved_process_job(self):
        secret = self._write_manifest()
        record = create_signed_job_resolver(intake_root=str(self.root), manifest_secret=secret)("job-123")
        self.assertEqual(record.job_id, "job-123")
        self.assertEqual(record.source_id, "parol6-source")
        self.assertTrue(record.process_permitted)

    def test_signed_manifest_rejects_wrong_secret(self):
        self._write_manifest()
        resolver = create_signed_job_resolver(intake_root=str(self.root), manifest_secret=b"x" * 32)
        with self.assertRaisesRegex(Parol6ToolError, "SIGNATURE_INVALID"):
            resolver("job-123")

    def test_signed_manifest_rejects_non_process_grant(self):
        secret = self._write_manifest(status="DOWNLOAD")
        resolver = create_signed_job_resolver(intake_root=str(self.root), manifest_secret=secret)
        with self.assertRaisesRegex(Parol6ToolError, "PROCESS_AUTHORIZATION_MISSING"):
            resolver("job-123")

    def test_signed_manifest_rejects_invalid_job_id(self):
        secret = self._write_manifest()
        resolver = create_signed_job_resolver(intake_root=str(self.root), manifest_secret=secret)
        with self.assertRaisesRegex(Parol6ToolError, "INVALID_PAROL6_JOB_ID"):
            resolver("../job-123")

    def test_reads_only_registered_private_pdf(self):
        self.assertEqual(_read_private_pdf(self.root, self.record), self.pdf)

    def test_hash_mismatch_fails_closed(self):
        bad = IntakeRecord(**{**self.record.__dict__, "sha256": "0" * 64})
        with self.assertRaisesRegex(Parol6ToolError, "PDF_SHA256_MISMATCH"):
            _read_private_pdf(self.root, bad)

    def test_symlink_is_rejected(self):
        self.file.unlink()
        self.file.symlink_to(self.job / "other.pdf")
        with self.assertRaises(OSError):
            _read_private_pdf(self.root, self.record)

    def test_page_numbers_are_preserved(self):
        text, pages = _number_pages("first page\fsecond page\f")
        self.assertEqual(pages, 2)
        self.assertIn("[PAGE 1]", text)
        self.assertIn("[PAGE 2]", text)

    def test_missing_or_ambiguous_exit_marker_fails(self):
        with self.assertRaisesRegex(Parol6ToolError, "MISSING_OR_AMBIGUOUS"):
            _parse_exit_marker("no marker")
        with self.assertRaisesRegex(Parol6ToolError, "MISSING_OR_AMBIGUOUS"):
            _parse_exit_marker(f"{STATUS_MARKER}0\n{STATUS_MARKER}0")

    def test_nonzero_exit_is_parsed_for_caller_rejection(self):
        self.assertEqual(_parse_exit_marker(f"{STATUS_MARKER}2"), 2)


if __name__ == "__main__":
    unittest.main()
