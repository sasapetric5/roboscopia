"""Tests for trusted local PDF staging and signed owner-bound manifests."""
import hashlib
import os
import tempfile
import unittest
from pathlib import Path

from roboscopia_parol6_tool import IntakeRecord, Parol6ToolError, create_signed_job_resolver
from roboscopia_parol6_intake import create_parol6_private_intake_writer


class PrivateIntakeWriterTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "intake"
        self.root.mkdir(mode=0o700)
        self.root.chmod(0o700)
        self.pdf = b"%PDF-1.7\nPAROL6 local intake fixture"
        self.record = IntakeRecord(
            job_id="job-intake-1",
            source_id="source-parol6",
            file_name="registered.pdf",
            document_id="document-parol6",
            sha256=hashlib.sha256(self.pdf).hexdigest(),
            owner_user_id="owner-7",
            process_permitted=True,
        )
        self.secret = b"private-intake-test-secret-32-bytes-minimum"
        self.authorization = {
            "operation": "PROCESS",
            "status": "APPROVED",
            "decisionId": "grant-parol6-1",
            "evaluatedAt": 1798050000,
        }
        self.assert_calls = 0
        self.writer = create_parol6_private_intake_writer(
            intake_root=str(self.root),
            manifest_secret=self.secret,
            resolve_job=lambda job_id: self.record,
            assert_process=self.assert_process,
        )

    async def assert_process(self, record, context):
        self.assertEqual(record.job_id, "job-intake-1")
        self.assertEqual(context, "trusted-intake-context")
        self.assert_calls += 1
        return self.authorization

    async def asyncTearDown(self):
        self.temp.cleanup()

    async def test_stages_pdf_and_python_resolver_verifies_signed_owner_manifest(self):
        result = await self.writer("job-intake-1", self.pdf, "trusted-intake-context")
        self.assertFalse(result["duplicate"])
        self.assertEqual(result["sha256"], self.record.sha256)
        self.assertEqual(result["ownerUserId"], "owner-7")
        self.assertEqual((self.root / "job-intake-1" / "registered.pdf").read_bytes(), self.pdf)
        resolver = create_signed_job_resolver(
            intake_root=str(self.root), manifest_secret=self.secret
        )
        resolved = resolver("job-intake-1")
        self.assertEqual(resolved.owner_user_id, "owner-7")
        self.assertEqual(resolved.sha256, self.record.sha256)
        self.assertTrue(resolved.process_permitted)
        self.assertEqual(self.assert_calls, 1)

    async def test_same_job_and_same_pdf_is_idempotent(self):
        first = await self.writer("job-intake-1", self.pdf, "trusted-intake-context")
        second = await self.writer("job-intake-1", self.pdf, "trusted-intake-context")
        self.assertFalse(first["duplicate"])
        self.assertTrue(second["duplicate"])
        self.assertEqual(self.assert_calls, 2)

    async def test_pdf_hash_mismatch_fails_before_any_files_are_created(self):
        bad_record = IntakeRecord(**{**self.record.__dict__, "sha256": "0" * 64})
        writer = create_parol6_private_intake_writer(
            intake_root=str(self.root), manifest_secret=self.secret,
            resolve_job=lambda job_id: bad_record,
            assert_process=self.assert_process,
        )
        with self.assertRaisesRegex(Parol6ToolError, "SHA256_MISMATCH"):
            await writer("job-intake-1", self.pdf, "trusted-intake-context")
        self.assertFalse((self.root / "job-intake-1").exists())

    async def test_non_process_or_missing_grant_fails_closed(self):
        writer = create_parol6_private_intake_writer(
            intake_root=str(self.root), manifest_secret=self.secret,
            resolve_job=lambda job_id: self.record,
            assert_process=lambda record, context: {
                "operation": "DOWNLOAD", "status": "APPROVED",
                "decisionId": "grant-parol6-1", "evaluatedAt": 1798050000,
            },
        )
        with self.assertRaisesRegex(Parol6ToolError, "PROCESS_AUTHORIZATION_MISSING"):
            await writer("job-intake-1", self.pdf, "trusted-intake-context")
        self.assertFalse((self.root / "job-intake-1").exists())

    async def test_conflicting_existing_job_cannot_be_overwritten(self):
        await self.writer("job-intake-1", self.pdf, "trusted-intake-context")
        changed = b"%PDF-1.7\nDifferent bytes"
        bad_record = IntakeRecord(**{
            **self.record.__dict__, "sha256": hashlib.sha256(changed).hexdigest()
        })
        writer = create_parol6_private_intake_writer(
            intake_root=str(self.root), manifest_secret=self.secret,
            resolve_job=lambda job_id: bad_record,
            assert_process=self.assert_process,
        )
        with self.assertRaisesRegex(Parol6ToolError, "ALREADY_STAGED_DIFFERENT_CONTENT"):
            await writer("job-intake-1", changed, "trusted-intake-context")
        self.assertEqual((self.root / "job-intake-1" / "registered.pdf").read_bytes(), self.pdf)

    async def test_symlinked_job_directory_is_rejected(self):
        target = self.root / "target"
        target.mkdir(mode=0o700)
        target.chmod(0o700)
        (self.root / "job-intake-1").symlink_to(target, target_is_directory=True)
        with self.assertRaises((OSError, Parol6ToolError)):
            await self.writer("job-intake-1", self.pdf, "trusted-intake-context")
        self.assertEqual(list(target.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
