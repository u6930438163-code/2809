import unittest
import json
from pathlib import Path
import re
import subprocess
import sys
from boot_smoke import proof

class BootProofTest(unittest.TestCase):
    def record(self, mode="bios"):
        # Parser tests only; never represented as actual guest evidence.
        return ("ARS28_NATIVE_PROOF_V1 socket=ok answer=-1\r\n" + "BASTILLA_BOOT_PROOF_V1 mode=" + mode +
                " kernel=6.12.0-amd64 pid1=systemd daemon=ipc-ok boot_id=12345678-1234-1234-1234-123456789abc\r\n").encode()

    def test_exact_record(self):
        self.assertEqual(proof(self.record(), "bios", b"Linux version 6.12")["daemon_ipc"], "ok")

    def test_wrong_firmware(self):
        self.assertIsNone(proof(self.record(), "uefi", b"Linux version 6.12"))

    def test_no_kernel(self):
        self.assertIsNone(proof(self.record(), "bios", b""))

    def test_failed_daemon_unknown_marker(self):
        self.assertIsNone(proof(self.record().replace(b"ipc-ok", b"unavailable"), "bios", b"Linux version 6.12"))

    def test_multiple_records(self):
        self.assertIsNone(proof(self.record() * 2, "bios", b"Linux version 6.12"))

    def test_console_cannot_supply_proof(self):
        self.assertIsNone(proof(b"", "bios", b"Linux version 6.12\n" + self.record()))

    def test_missing_ars28_socket(self):
        self.assertIsNone(proof(self.record().split(b"\r\n",1)[1],"bios",b"Linux version 6.12"))


class DaemonStatusContract(unittest.TestCase):
    def test_exact_live_script_checker(self):
        # Exercise the actual inline verifier using the daemon's wire response envelope.
        script = Path(__file__).with_name("live-boot-proof.sh").read_text()
        checks = re.findall(r"python3 -c '([^']+)'", script)
        self.assertEqual(len(checks), 1)
        valid = {"ok": True, "result": {"scheduler_running": True, "concurrency_limit": 2}}
        for value, expected in [
            (valid, 0),
            ({"ok": False, "result": valid["result"]}, 1),
            ({"ok": True, "scheduler_running": True, "concurrency_limit": 2}, 1),
            ({"ok": True, "result": {"scheduler_running": False, "concurrency_limit": 2}}, 1),
            ({"ok": True, "result": {"scheduler_running": True, "concurrency_limit": 1}}, 1),
        ]:
            with self.subTest(value=value):
                run = subprocess.run([sys.executable, "-c", checks[0]], input=json.dumps(value), text=True, capture_output=True)
                self.assertEqual(run.returncode, expected)
