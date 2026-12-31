import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("smoke", Path(__file__).with_name("boot-smoke.py"))
smoke = importlib.util.module_from_spec(spec)
assert spec.loader
spec.loader.exec_module(smoke)


class OriginalBootTest(unittest.TestCase):
    def record(self):
        return b"BASTILLA_ORIGINAL_PROOF_V1 mode=bios kernel=6.12.0-amd64 pid1=systemd backend=authenticated-loopback uid=100 graphical=active sddm=observed plasma=not-observed boot_id=12345678-1234-1234-1234-123456789abc\n"

    def test_strict_real_shape(self):
        log = b"Linux version 6.12"
        record = self.record()
        result = smoke.proof(record, "bios", log)
        self.assertEqual(result["service_uid"], 100)
        self.assertFalse(result["visible_gui_verified"])
        self.assertIsNone(smoke.proof(record, "uefi", log))
        self.assertIsNone(smoke.proof(record, "bios", b""))
        self.assertIsNone(smoke.proof(record * 2, "bios", log))
        self.assertIsNone(smoke.proof(record.replace(b"uid=100", b"uid=0"), "bios", log))
        self.assertIsNone(smoke.proof(record.replace(b"authenticated-loopback", b"anonymous"), "bios", log))
        self.assertIsNone(smoke.proof(record.replace(b"sddm=observed", b"sddm=unknown"), "bios", log))
        self.assertIsNone(smoke.proof(b"", "bios", log + record))
