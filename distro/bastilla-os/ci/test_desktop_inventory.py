from pathlib import Path
import tempfile
import unittest

from desktop_inventory import validate, REQUIRED


class DesktopInventoryTest(unittest.TestCase):
    def write(self, path, packages):
        path.write_text("binary_package\tversion\tsource_package\tsource_version\n" +
                        "".join(f"{p}\t{v}\t{p}\t{v}\n" for p, v in packages.items()))

    def test_complete_real_shape(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "inventory.tsv"
            packages = {key: "4:6.3.6-1" for key in REQUIRED}
            self.write(path, packages)
            self.assertTrue(validate(path)["verified"])
            del packages["sddm"]
            self.write(path, packages)
            with self.assertRaisesRegex(ValueError, "sddm"):
                validate(path)
            packages["sddm"] = "0.21-1"
            packages["plasma-desktop"] = "4:5.27.1-1"
            self.write(path, packages)
            with self.assertRaisesRegex(ValueError, "not Plasma 6"):
                validate(path)
