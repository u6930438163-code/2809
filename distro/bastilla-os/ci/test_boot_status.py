"""Regression: real daemon Handler envelope and optional actual CLI Unix IPC."""
import errno
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import struct
import subprocess
import sys
import tempfile
import time
import unittest

from validate_boot_status import valid_status

DAEMON = Path(__file__).resolve().parents[3] / "deploy/daemon/bastilla-autonomous.py"
VALIDATOR = Path(__file__).with_name("validate_boot_status.py")
spec = importlib.util.spec_from_file_location("autonomous_daemon", DAEMON)
daemon = importlib.util.module_from_spec(spec)
assert spec.loader
spec.loader.exec_module(daemon)


class BootStatusTests(unittest.TestCase):
    def test_real_handler_with_running_scheduler_and_sqlite_queue(self):
        class LocalPeer:
            def settimeout(self, value):
                pass

            def getsockopt(self, *args):
                return struct.pack("3i", os.getpid(), os.getuid(), os.getgid())

        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            queue = daemon.Queue(path / "jobs.db")
            scheduler = daemon.Scheduler(queue, path, concurrency=2)
            scheduler.start()
            try:
                # The actual handler and a real dispatch/scheduler/database.
                # Only Unix transport is replaced, for hosts restricting AF_UNIX.
                control = daemon.Control.__new__(daemon.Control)
                control.queue, control.scheduler = queue, scheduler
                handler = daemon.Handler.__new__(daemon.Handler)
                handler.request = LocalPeer()
                handler.server = control
                handler.rfile = io.BytesIO(b'{"action":"status"}\n')
                handler.wfile = io.BytesIO()
                handler.handle()
                raw = handler.wfile.getvalue()
                self.assertTrue(valid_status(raw))
                result = subprocess.run([sys.executable, str(VALIDATOR)], input=raw,
                                        capture_output=True, timeout=5)
                self.assertEqual(result.returncode, 0)
                data = json.loads(raw)
                self.assertTrue(data["ok"])
                self.assertNotIn("scheduler_running", data)
                self.assertTrue(data["result"]["scheduler_running"])
                for key, value in (("scheduler_running", False), ("concurrency_limit", 3),
                                   ("concurrency_limit", 2.0), ("storage", "memory"),
                                   ("scheduler_error", "error"), ("paused", True)):
                    tampered = {**data, "result": {**data["result"], key: value}}
                    self.assertFalse(valid_status(json.dumps(tampered).encode()), key)
                self.assertFalse(valid_status(json.dumps({"ok": True, **data["result"]}).encode()))
                self.assertFalse(valid_status(json.dumps({**data, "ok": False}).encode()))
                missing = dict(data["result"])
                del missing["scheduler_error"]
                self.assertFalse(valid_status(json.dumps({**data, "result": missing}).encode()))
            finally:
                scheduler.stop()

    def test_malformed_status_rejected(self):
        for raw in (b"", b"invalid json", b"[]", b'{"ok":true,"ok":true}', b"x" * 17_000):
            self.assertFalse(valid_status(raw))

    @unittest.skipIf(os.geteuid() == 0, "daemon refuses root, run as unprivileged user")
    def test_actual_cli_status_envelope(self):
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM):
                pass
        except PermissionError as exc:
            if exc.errno in {errno.EPERM, errno.EACCES}:
                self.skipTest("local AF_UNIX unavailable by host policy")
            raise
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            run = path / "run"
            run.mkdir(mode=0o700)
            sock = run / "control.sock"
            command = [sys.executable, str(DAEMON), "--socket", str(sock)]
            proc = subprocess.Popen([*command, "serve", "--state-dir", str(path / "state"),
                                     "--concurrency", "2"], stdout=subprocess.DEVNULL,
                                    stderr=subprocess.DEVNULL)
            try:
                for _ in range(60):
                    if proc.poll() is not None:
                        self.fail("daemon terminated before IPC")
                    if sock.exists():
                        reply = subprocess.run([*command, "status"], capture_output=True, timeout=5)
                        if reply.returncode == 0:
                            self.assertTrue(valid_status(reply.stdout))
                            validator = subprocess.run([sys.executable, str(VALIDATOR)],
                                                       input=reply.stdout, capture_output=True, timeout=5)
                            self.assertEqual(validator.returncode, 0)
                            return
                    time.sleep(.05)
                self.fail("daemon socket never became ready")
            finally:
                proc.terminate()
                proc.wait(timeout=10)
