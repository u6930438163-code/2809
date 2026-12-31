import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("verify_apt_proof", pathlib.Path(__file__).with_name("verify-apt-proof.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class AptProofTest(unittest.TestCase):
    def proof(self):
        return ("schema=BASTILLA_TARGET_APT_V1\ntarget=debian-13-trixie-chroot\n"
                "sources=trixie,trixie-updates,trixie-security\nupdate=success\n"
                "upgrade=success-no-removals\npackage_before_count=2400\npackage_after_count=2400\n"
                "updated_installed_versions=12\npending_regular_upgrades=0\nnot_upgraded_after=0\n"
                f"before_sha256={'a'*64}\nafter_sha256={'b'*64}\n")

    def test_valid(self):
        self.assertEqual(module.validate(self.proof())["updated_installed_versions"], 12)

    def test_refuse_wrong_target_and_false_success(self):
        for text in (self.proof().replace("debian-13-trixie-chroot", "ubuntu-runner"),
                     self.proof().replace("update=success", "update=failed"),
                     self.proof().replace("package_after_count=2400", "package_after_count=2399"),
                     self.proof().replace("sources=trixie,trixie-updates,trixie-security", "sources=trixie")):
            with self.assertRaises(ValueError):
                module.validate(text)

    def test_pending_preserved(self):
        self.assertEqual(module.validate(self.proof().replace("pending_regular_upgrades=0",
                                                               "pending_regular_upgrades=5"))["pending_regular_upgrades"], 5)


if __name__ == "__main__":
    unittest.main()
