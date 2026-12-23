"""Factory/lifecycle tests with DeerFlow APIs stubbed (not a live AIO test)."""
import asyncio
import hashlib
import sys
import tempfile
import types
import unittest
from contextlib import asynccontextmanager
from pathlib import Path
from unittest.mock import patch

import roboscopia_parol6_tool as tool_module
from roboscopia_parol6_tool import IntakeRecord, Parol6ToolError, create_parol6_pdf_tool, STATUS_MARKER


class FakeSandbox:
    def __init__(self, *, command_result=None):
        self.uploads = []
        self.commands = []
        self.command_result = command_result or f"{STATUS_MARKER}0"
        self.downloads = 0

    async def update_file(self, path, content):
        self.uploads.append((path, content))

    async def execute_command(self, command, timeout=None):
        self.commands.append((command, timeout))
        if command.startswith("rm -f "):
            return "cleaned"
        return self.command_result

    async def download_file(self, path, max_bytes=None):
        self.downloads += 1
        return b"page one\fpage two\f"


class Parol6ToolFactoryTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "intake"
        self.root.mkdir(mode=0o700)
        self.root.chmod(0o700)
        job_dir = self.root / "job-1"
        job_dir.mkdir(mode=0o700)
        job_dir.chmod(0o700)
        self.pdf = b"%PDF-1.7\nfixture"
        pdf_path = job_dir / "registered.pdf"
        pdf_path.write_bytes(self.pdf)
        pdf_path.chmod(0o600)
        self.record = IntakeRecord(
            job_id="job-1",
            source_id="source-1",
            file_name="registered.pdf",
            document_id="document-1",
            sha256=hashlib.sha256(self.pdf).hexdigest(),
            owner_user_id="owner-1",
            process_permitted=True,
        )
        self.sandbox = FakeSandbox()
        self.authorized_scopes = 0
        self.sandbox_initializations = 0

        @asynccontextmanager
        async def auth_scope(runtime):
            self.authorized_scopes += 1
            yield

        async def ensure_sandbox(runtime):
            self.sandbox_initializations += 1
            return self.sandbox

        langchain = types.ModuleType("langchain")
        langchain_tools = types.ModuleType("langchain.tools")
        langchain_tools.tool = lambda **kwargs: (lambda fn: fn)
        deerflow = types.ModuleType("deerflow")
        deerflow.__path__ = []
        deerflow_tools = types.ModuleType("deerflow.tools")
        deerflow_types = types.ModuleType("deerflow.tools.types")
        deerflow_types.Runtime = object
        deerflow_sandbox = types.ModuleType("deerflow.sandbox")
        deerflow_sandbox_tools = types.ModuleType("deerflow.sandbox.tools")
        deerflow_sandbox_tools.ensure_sandbox_initialized_async = ensure_sandbox
        deerflow_sandbox_tools.sandbox_authorization_scope_async = auth_scope
        deerflow_runtime = types.ModuleType("deerflow.runtime")
        deerflow_runtime.__path__ = []
        deerflow_user_context = types.ModuleType("deerflow.runtime.user_context")
        deerflow_user_context.resolve_runtime_user_id = lambda runtime: getattr(runtime, "user_id", "owner-1")
        deerflow_config = types.ModuleType("deerflow.config")
        deerflow_config.__path__ = []
        deerflow_config_paths = types.ModuleType("deerflow.config.paths")
        deerflow_config_paths.make_safe_user_id = lambda user_id: user_id
        self.modules = {
            "langchain": langchain,
            "langchain.tools": langchain_tools,
            "deerflow": deerflow,
            "deerflow.tools": deerflow_tools,
            "deerflow.tools.types": deerflow_types,
            "deerflow.sandbox": deerflow_sandbox,
            "deerflow.sandbox.tools": deerflow_sandbox_tools,
            "deerflow.runtime": deerflow_runtime,
            "deerflow.runtime.user_context": deerflow_user_context,
            "deerflow.config": deerflow_config,
            "deerflow.config.paths": deerflow_config_paths,
        }
        self.patch = patch.dict(sys.modules, self.modules)
        self.patch.start()
        self.addCleanup(self.patch.stop)

    async def asyncTearDown(self):
        self.temp.cleanup()

    async def test_valid_job_uses_scoped_sandbox_and_cleans_files(self):
        tool = create_parol6_pdf_tool(
            intake_root=str(self.root),
            resolve_job=lambda job_id: self.record,
            assert_process=lambda record, runtime: True,
        )
        result = await tool("job-1", object())
        self.assertEqual(self.authorized_scopes, 1)
        self.assertEqual(self.sandbox_initializations, 1)
        self.assertEqual(self.sandbox.uploads[0][0], "/tmp/roboscopia-parol6/input.pdf")
        self.assertEqual(self.sandbox.uploads[0][1], self.pdf)
        self.assertIn("[PAGE 1]", result)
        self.assertIn("[PAGE 2]", result)
        self.assertEqual(self.sandbox.downloads, 1)
        extraction_commands = [command for command, _ in self.sandbox.commands if not command.startswith("rm -f ")]
        self.assertEqual(len(extraction_commands), 1)
        self.assertEqual(extraction_commands[0].count("pdftotext"), 1)
        self.assertEqual(extraction_commands[0].count("command -v timeout"), 1)
        self.assertTrue(any(command.startswith("rm -f ") for command, _ in self.sandbox.commands))

    async def test_runtime_owner_mismatch_prevents_sandbox_creation(self):
        tool = create_parol6_pdf_tool(
            intake_root=str(self.root),
            resolve_job=lambda job_id: self.record,
            assert_process=lambda record, runtime: True,
        )
        with self.assertRaisesRegex(Parol6ToolError, "PAROL6_JOB_OWNER_MISMATCH"):
            await tool("job-1", types.SimpleNamespace(user_id="another-owner"))
        self.assertEqual(self.sandbox_initializations, 0)
        self.assertEqual(self.sandbox.uploads, [])



    async def test_extraction_timeout_fails_closed_and_attempts_cleanup(self):
        class SlowSandbox(FakeSandbox):
            async def execute_command(self, command, timeout=None):
                self.commands.append((command, timeout))
                if command.startswith("rm -f "):
                    return "cleaned"
                await asyncio.sleep(1)
                return self.command_result

        self.sandbox = SlowSandbox()
        tool = create_parol6_pdf_tool(
            intake_root=str(self.root),
            resolve_job=lambda job_id: self.record,
            assert_process=lambda record, runtime: True,
        )
        with patch.object(tool_module, "EXECUTION_TIMEOUT_SECONDS", 0.01):
            with self.assertRaisesRegex(Parol6ToolError, "PDF_EXTRACTION_TIMEOUT"):
                await tool("job-1", object())
        self.assertEqual(self.sandbox.downloads, 0)
        self.assertTrue(any(command.startswith("rm -f ") for command, _ in self.sandbox.commands))

    async def test_process_denial_prevents_sandbox_creation(self):
        tool = create_parol6_pdf_tool(
            intake_root=str(self.root),
            resolve_job=lambda job_id: self.record,
            assert_process=lambda record, runtime: False,
        )
        with self.assertRaisesRegex(Parol6ToolError, "PROCESS_NOT_AUTHORIZED"):
            await tool("job-1", object())
        self.assertEqual(self.sandbox_initializations, 0)
        self.assertEqual(self.sandbox.uploads, [])

    async def test_invalid_job_id_is_rejected_before_resolution(self):
        calls = []
        tool = create_parol6_pdf_tool(
            intake_root=str(self.root),
            resolve_job=lambda job_id: calls.append(job_id),
            assert_process=lambda record, runtime: True,
        )
        with self.assertRaisesRegex(Parol6ToolError, "INVALID_PAROL6_JOB_ID"):
            await tool("../escape", object())
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
