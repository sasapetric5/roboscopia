"""Unit tests for the pure PAROL6 intake and output-contract helpers."""
import hashlib
import os
import tempfile
import unittest
from pathlib import Path

from roboscopia_parol6_tool import (
    IntakeRecord,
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
            process_permitted=True,
        )

    def tearDown(self):
        self.temp.cleanup()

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
