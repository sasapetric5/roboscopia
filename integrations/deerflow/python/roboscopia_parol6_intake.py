"""Trusted, fail-closed local PDF intake writer for PAROL6 DeerFlow runs."""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import re
import stat
from pathlib import Path
from typing import Awaitable, Callable

from roboscopia_parol6_tool import IntakeRecord, Parol6ToolError

JOB_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
SHA256_RE = re.compile(r"^[a-f0-9]{64}$")
MAX_PDF_BYTES = 25 * 1024 * 1024
MAX_MANIFEST_BYTES = 16_384
SCHEMA_VERSION = "2.1.0"


def _fail(code: str) -> None:
    raise Parol6ToolError(code)


def _canonical_json(value: object) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def _private_directory(path: Path) -> int:
    if not path.is_absolute():
        _fail("INTAKE_ROOT_MUST_BE_ABSOLUTE")
    details = path.lstat()
    if (stat.S_ISLNK(details.st_mode) or not stat.S_ISDIR(details.st_mode)
            or stat.S_IMODE(details.st_mode) != 0o700 or details.st_uid != os.geteuid()):
        _fail("INTAKE_ROOT_NOT_PRIVATE")
    if str(path.resolve(strict=True)) != str(path):
        _fail("INTAKE_ROOT_PATH_MISMATCH")
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0))
    info = os.fstat(fd)
    if (not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o700
            or info.st_uid != os.geteuid()):
        os.close(fd)
        _fail("INTAKE_ROOT_NOT_PRIVATE")
    return fd


def _read_at(directory_fd: int, name: str, max_bytes: int) -> bytes:
    if not name or name in {".", ".."} or "/" in name or "\\" in name:
        _fail("INTAKE_FILENAME_INVALID")
    fd = os.open(name, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0), dir_fd=directory_fd)
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or
                info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600 or
                info.st_size < 1 or info.st_size > max_bytes):
            _fail("INTAKE_FILE_MODE_OR_SIZE_REJECTED")
        chunks: list[bytes] = []
        remaining = max_bytes + 1
        while remaining:
            part = os.read(fd, min(1024 * 1024, remaining))
            if not part:
                break
            chunks.append(part)
            remaining -= len(part)
        content = b"".join(chunks)
        if len(content) != info.st_size or len(content) > max_bytes:
            _fail("INTAKE_FILE_SIZE_MISMATCH")
        return content
    finally:
        os.close(fd)


def _write_at(directory_fd: int, name: str, content: bytes) -> None:
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(name, flags, 0o600, dir_fd=directory_fd)
    try:
        os.fchmod(fd, 0o600)
        view = memoryview(content)
        while view:
            written = os.write(fd, view)
            if written <= 0:
                _fail("INTAKE_FILE_WRITE_FAILED")
            view = view[written:]
        os.fsync(fd)
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or
                info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600 or
                info.st_size != len(content)):
            _fail("INTAKE_FILE_POSTWRITE_CHECK_FAILED")
    except Exception:
        try:
            os.unlink(name, dir_fd=directory_fd)
        except OSError:
            pass
        raise
    finally:
        os.close(fd)


def _verify_existing(directory_fd: int, payload: dict, signature: str, expected_pdf: bytes,
                     secret: bytes) -> bool:
    try:
        existing_pdf = _read_at(directory_fd, payload["fileName"], MAX_PDF_BYTES)
        raw_manifest = _read_at(directory_fd, "job-manifest.json", MAX_MANIFEST_BYTES)
        envelope = json.loads(raw_manifest.decode("utf-8"))
        if not isinstance(envelope, dict) or set(envelope) != {"payload", "signature"}:
            return False
        existing_payload = envelope["payload"]
        existing_signature = envelope["signature"]
        if not isinstance(existing_payload, dict) or not isinstance(existing_signature, str):
            return False
        expected_signature = hmac.new(secret, _canonical_json(existing_payload), hashlib.sha256).hexdigest()
        return (
            hmac.compare_digest(existing_signature, expected_signature)
            and _canonical_json(existing_payload) == _canonical_json(payload)
            and hashlib.sha256(existing_pdf).hexdigest() == payload["sha256"]
            and hmac.compare_digest(existing_pdf, expected_pdf)
            and signature == expected_signature
        )
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, KeyError, TypeError):
        return False


def _stage_private_pdf(root: Path, record: IntakeRecord, pdf: bytes, process_authorization: dict,
                       secret: bytes) -> dict:
    if (not JOB_ID_RE.fullmatch(record.job_id or "") or
            not JOB_ID_RE.fullmatch(record.source_id or "") or
            not JOB_ID_RE.fullmatch(record.document_id or "") or
            not JOB_ID_RE.fullmatch(record.owner_user_id or "") or
            not record.file_name or Path(record.file_name).name != record.file_name or
            "/" in record.file_name or "\\" in record.file_name or
            not SHA256_RE.fullmatch(record.sha256 or "")):
        _fail("PAROL6_INTAKE_RECORD_INVALID")
    if not isinstance(pdf, bytes) or len(pdf) < 8 or len(pdf) > MAX_PDF_BYTES or not pdf.startswith(b"%PDF-"):
        _fail("PAROL6_INTAKE_PDF_INVALID")
    actual_sha = hashlib.sha256(pdf).hexdigest()
    if actual_sha != record.sha256:
        _fail("PAROL6_INTAKE_PDF_SHA256_MISMATCH")
    if (not isinstance(process_authorization, dict) or
            set(process_authorization) != {"operation", "status", "decisionId", "evaluatedAt"} or
            process_authorization.get("operation") != "PROCESS" or
            process_authorization.get("status") != "APPROVED" or
            not isinstance(process_authorization.get("decisionId"), str) or
            not JOB_ID_RE.fullmatch(process_authorization["decisionId"]) or
            not isinstance(process_authorization.get("evaluatedAt"), int) or
            isinstance(process_authorization.get("evaluatedAt"), bool) or
            process_authorization["evaluatedAt"] < 0):
        _fail("PAROL6_PROCESS_AUTHORIZATION_MISSING")

    payload = {
        "schemaVersion": SCHEMA_VERSION,
        "jobId": record.job_id,
        "sourceId": record.source_id,
        "documentId": record.document_id,
        "fileName": record.file_name,
        "sha256": record.sha256,
        "ownerUserId": record.owner_user_id,
        "processAuthorization": process_authorization,
    }
    signature = hmac.new(secret, _canonical_json(payload), hashlib.sha256).hexdigest()
    envelope = _canonical_json({"payload": payload, "signature": signature})
    if len(envelope) > MAX_MANIFEST_BYTES:
        _fail("PAROL6_JOB_MANIFEST_TOO_LARGE")

    root_fd = _private_directory(root)
    job_fd = None
    created_directory = False
    created_files: list[str] = []
    try:
        try:
            os.mkdir(record.job_id, 0o700, dir_fd=root_fd)
            created_directory = True
        except FileExistsError:
            pass
        job_fd = os.open(
            record.job_id,
            os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0),
            dir_fd=root_fd,
        )
        info = os.fstat(job_fd)
        if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid()
                or stat.S_IMODE(info.st_mode) != 0o700):
            _fail("INTAKE_DIRECTORY_NOT_PRIVATE")
        if not created_directory:
            if _verify_existing(job_fd, payload, signature, pdf, secret):
                return {
                    "jobId": record.job_id, "sourceId": record.source_id,
                    "documentId": record.document_id, "ownerUserId": record.owner_user_id,
                    "sha256": actual_sha, "byteSize": len(pdf), "duplicate": True,
                }
            _fail("INTAKE_JOB_ALREADY_STAGED_DIFFERENT_CONTENT")
        try:
            _write_at(job_fd, record.file_name, pdf)
            created_files.append(record.file_name)
            _write_at(job_fd, "job-manifest.json", envelope)
            created_files.append("job-manifest.json")
            os.fsync(job_fd)
        except Exception:
            for name in reversed(created_files):
                try:
                    os.unlink(name, dir_fd=job_fd)
                except OSError:
                    pass
            raise
        return {
            "jobId": record.job_id, "sourceId": record.source_id,
            "documentId": record.document_id, "ownerUserId": record.owner_user_id,
            "sha256": actual_sha, "byteSize": len(pdf), "duplicate": False,
        }
    except Exception:
        if created_directory and job_fd is not None:
            try:
                os.close(job_fd)
                job_fd = None
                os.rmdir(record.job_id, dir_fd=root_fd)
            except OSError:
                pass
        raise
    finally:
        if job_fd is not None:
            os.close(job_fd)
        os.close(root_fd)


def create_parol6_private_intake_writer(*, intake_root: str,
        manifest_secret: bytes | str,
        resolve_job: Callable[[str], IntakeRecord | Awaitable[IntakeRecord]],
        assert_process: Callable[[IntakeRecord, object], dict | Awaitable[dict]]):
    """Create a trusted intake writer; model input is limited to jobId and PDF bytes."""
    root = Path(intake_root)
    secret = manifest_secret.encode("utf-8") if isinstance(manifest_secret, str) else manifest_secret
    if not root.is_absolute() or not isinstance(secret, bytes) or len(secret) < 32:
        raise ValueError("PAROL6_INTAKE_WRITER_CONFIG_INVALID")
    if not callable(resolve_job) or not callable(assert_process):
        raise TypeError("PAROL6_INTAKE_WRITER_DEPENDENCIES_REQUIRED")

    async def maybe_await(value):
        return await value if hasattr(value, "__await__") else value

    async def stage_pdf(job_id: str, pdf_bytes: bytes, context: object = None) -> dict:
        if not isinstance(job_id, str) or not JOB_ID_RE.fullmatch(job_id):
            _fail("INVALID_PAROL6_JOB_ID")
        record = await maybe_await(resolve_job(job_id))
        if not isinstance(record, IntakeRecord) or record.job_id != job_id or not record.process_permitted:
            _fail("PAROL6_JOB_NOT_FOUND_OR_NOT_PROCESS_ELIGIBLE")
        decision = await maybe_await(assert_process(record, context))
        result = await asyncio.to_thread(_stage_private_pdf, root, record, bytes(pdf_bytes), decision, secret)
        return result

    return stage_pdf
