import unittest
from boot_smoke import proof

class BootProofTest(unittest.TestCase):
    def record(self, mode="bios"):
        # Parser tests only; never represented as actual guest evidence.
        return ("Linux version 6.12\nBASTILLA_BOOT_PROOF_V1 mode=" + mode +
                " kernel=6.12.0-amd64 pid1=systemd daemon=ipc-ok boot_id=12345678-1234-1234-1234-123456789abc\r\n").encode()

    def test_exact_record(self):
        self.assertEqual(proof(self.record(), "bios")["daemon_ipc"], "ok")

    def test_wrong_firmware(self):
        self.assertIsNone(proof(self.record(), "uefi"))

    def test_no_kernel(self):
        self.assertIsNone(proof(self.record().split(b"\n", 1)[1], "bios"))

    def test_failed_daemon_unknown_marker(self):
        self.assertIsNone(proof(self.record().replace(b"ipc-ok", b"unavailable"), "bios"))

    def test_multiple_records(self):
        self.assertIsNone(proof(self.record() * 2, "bios"))
