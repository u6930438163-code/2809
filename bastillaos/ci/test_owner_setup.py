"""Owner setup tests: sandbox-only paths and injected service operations."""
import importlib.machinery
import importlib.util
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

path = Path(__file__).resolve().parents[1] / "system-package/bin/bastillaos-setup"
loader = importlib.machinery.SourceFileLoader("owner_setup", str(path))
spec = importlib.util.spec_from_loader(loader.name, loader)
setup = importlib.util.module_from_spec(spec)
assert spec.loader
spec.loader.exec_module(setup)


class OwnerSetupFileTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name)
        self.uid, self.gid = os.getuid(), os.getgid()
        self.directory = setup.secure_directory(self.path, self.uid, self.gid)
        self.config = self.path / "bastillaos/system.env"

    def tearDown(self):
        os.close(self.directory)
        self.temp.cleanup()

    def create(self, with_mcp=False):
        return setup.create_config(self.directory, with_mcp, self.uid, self.gid)

    def test_create_idempotent_and_distinct_mcp(self):
        created, operator, mcp = self.create(True)
        self.assertTrue(created)
        self.assertTrue(mcp)
        self.assertEqual(len(operator), 64)
        raw = self.config.read_bytes()
        self.assertEqual(self.config.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.config.parent.stat().st_mode & 0o777, 0o700)
        self.assertEqual(self.config.stat().st_nlink, 1)
        self.assertNotEqual(operator.encode(), raw.split(b"MCP_AUTH_TOKEN=")[1].splitlines()[0])
        self.assertNotIn(b"GEMINI_API_KEY=", raw)
        self.assertNotIn(b"VLLM_API_KEY=", raw)
        self.assertEqual(self.create(True), (False, operator, True))
        self.assertEqual(self.config.read_bytes(), raw)

    def test_mcp_off_and_existing_file_is_never_rewritten(self):
        created, operator, mcp = self.create()
        self.assertTrue(created)
        self.assertFalse(mcp)
        raw = self.config.read_bytes()
        self.assertIn(b"MCP_ENABLED=false", raw)
        self.assertNotIn(b"MCP_AUTH_TOKEN=", raw)
        with self.assertRaises(setup.SetupError):
            self.create(True)
        self.assertEqual(self.config.read_bytes(), raw)
        self.assertEqual(self.create(), (False, operator, False))

    def test_symlink_and_insecure_mode_are_rejected(self):
        target = self.path / "untouched"
        target.write_text("owner data")
        self.config.symlink_to(target)
        with self.assertRaises(setup.SetupError):
            self.create()
        self.assertEqual(target.read_text(), "owner data")
        self.config.unlink()
        self.create()
        self.config.chmod(0o644)
        with self.assertRaises(setup.SetupError):
            self.create()

    def test_hardlink_rejected_and_file_preserved(self):
        self.create()
        raw = self.config.read_bytes()
        os.link(self.config, self.path / "linked")
        with self.assertRaises(setup.SetupError):
            self.create()
        self.assertEqual(self.config.read_bytes(), raw)

    def test_directory_symlink_rejected(self):
        other = self.path / "other"
        other.mkdir(mode=0o700)
        (other / "bastillaos").symlink_to(self.path / "bastillaos")
        with self.assertRaises(setup.SetupError):
            setup.secure_directory(other, self.uid, self.gid)

    def test_malformed_existing_config_preserved(self):
        self.config.write_bytes(b"SVL_OPERATOR_TOKEN=too-short\n")
        self.config.chmod(0o600)
        with self.assertRaises(setup.SetupError):
            self.create()
        self.assertEqual(self.config.read_bytes(), b"SVL_OPERATOR_TOKEN=too-short\n")


class OwnerSetupActivationTests(unittest.TestCase):
    def properties(self, name):
        return {"User": "bastilla-system", "NoNewPrivileges": "yes", "ProtectSystem": "strict",
                "FragmentPath": "/usr/lib/systemd/system/bastillaos-system.service",
                "DropInPaths": "", "MainPID": "123"}[name]

    def test_no_start_when_port_occupied(self):
        with mock.patch.object(setup, "ctl", return_value=SimpleNamespace(returncode=1)) as ctl, \
             mock.patch.object(setup, "read_unit_property", side_effect=self.properties), \
             mock.patch.object(setup, "listeners", return_value=["occupied"]):
            with self.assertRaises(setup.SetupError):
                setup.enable_service("x" * 64)
            self.assertFalse(any(c.args[:2] == ("enable", "--now") for c in ctl.call_args_list))

    def test_successful_enable_only_with_verified_service(self):
        calls = []
        def ctl(*args):
            calls.append(args)
            return SimpleNamespace(returncode=1 if args[0] in ("is-active", "is-enabled") and len(calls) <= 2 else 0)
        with mock.patch.object(setup, "ctl", side_effect=ctl), \
             mock.patch.object(setup, "read_unit_property", side_effect=self.properties), \
             mock.patch.object(setup, "listeners", return_value=[]), \
             mock.patch.object(setup, "service_verified", return_value=True) as verify:
            setup.enable_service("x" * 64)
            self.assertIn(("enable", "--now", setup.UNIT), calls)
            verify.assert_called_once_with("x" * 64)

    def test_failed_new_activation_rolls_back(self):
        calls = []
        def ctl(*args):
            calls.append(args)
            return SimpleNamespace(returncode=1 if args[0] in ("is-active", "is-enabled") and len(calls) <= 2 else 0)
        with mock.patch.object(setup, "ctl", side_effect=ctl), \
             mock.patch.object(setup, "read_unit_property", side_effect=self.properties), \
             mock.patch.object(setup, "listeners", return_value=[]), \
             mock.patch.object(setup, "service_verified", return_value=False), \
             mock.patch.object(setup.time, "sleep"):
            with self.assertRaises(setup.SetupError):
                setup.enable_service("x" * 64)
            self.assertIn(("stop", setup.UNIT), calls)
            self.assertIn(("disable", setup.UNIT), calls)

    def test_existing_active_unsafe_service_left_untouched(self):
        with mock.patch.object(setup, "ctl", return_value=SimpleNamespace(returncode=0)) as ctl, \
             mock.patch.object(setup, "read_unit_property", side_effect=self.properties), \
             mock.patch.object(setup, "service_verified", return_value=False):
            with self.assertRaises(setup.SetupError):
                setup.enable_service("x" * 64)
            self.assertFalse(any(c.args[0] in ("stop", "disable", "enable") for c in ctl.call_args_list))

    def test_custom_override_prevents_activation(self):
        def props(name):
            return "/etc/systemd/system/bastillaos-system.service.d/local.conf" if name == "DropInPaths" else self.properties(name)
        with mock.patch.object(setup, "ctl", return_value=SimpleNamespace(returncode=1)) as ctl, \
             mock.patch.object(setup, "read_unit_property", side_effect=props):
            with self.assertRaises(setup.SetupError):
                setup.enable_service("x" * 64)
            self.assertFalse(any(c.args[0] == "enable" for c in ctl.call_args_list))

    def test_actual_proof_parser_rejects_nonloopback_and_wrong_pid(self):
        safe = 'LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=123,fd=7))'
        with mock.patch.object(setup, "read_unit_property", side_effect=self.properties), \
             mock.patch.object(setup.pwd, "getpwnam", return_value=SimpleNamespace(pw_uid=100)), \
             mock.patch.object(setup.Path, "read_text", return_value="Uid:\t100\t100\t100\t100\n"), \
             mock.patch.object(setup, "listeners", return_value=[safe]) as rows, \
             mock.patch.object(setup, "request", side_effect=[(401, b""), (200, b"<!doctype html><html>")]):
            self.assertTrue(setup.service_verified("x" * 64))
            rows.return_value = [safe.replace("127.0.0.1:3000", "0.0.0.0:3000")]
            self.assertFalse(setup.service_verified("x" * 64))
            rows.return_value = [safe.replace("pid=123", "pid=124")]
            self.assertFalse(setup.service_verified("x" * 64))
