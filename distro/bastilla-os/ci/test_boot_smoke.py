import unittest
from boot_smoke import proof

class BootProofTest(unittest.TestCase):
    def record(self, mode="bios"):
        # Parser tests only; never represented as actual guest evidence.
        return ("BASTILLA_BOOT_PROOF_V1 mode=" + mode +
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

    def test_graphical_proof_independent_and_same_boot(self):
        from boot_smoke import desktop_proof
        boot_id = "12345678-1234-1234-1234-123456789abc"
        line = (f"BASTILLA_DESKTOP_PROOF_V1 mode=bios graphical_target=active display_manager=sddm process=observed plasma_process=not-observed boot_id={boot_id}\n").encode()
        result = desktop_proof(line, "bios", boot_id)
        self.assertEqual(result["display_manager"], "sddm")
        self.assertFalse(result["visible_gui_verified"])
        self.assertEqual(result["plasma_process"], "not-observed")
        self.assertIsNone(desktop_proof(line, "uefi", boot_id))
        self.assertIsNone(desktop_proof(line, "bios", "different"))
        self.assertIsNone(desktop_proof(line * 2, "bios", boot_id))
        self.assertIsNone(desktop_proof(self.record(), "bios", boot_id))
