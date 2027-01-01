import unittest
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
