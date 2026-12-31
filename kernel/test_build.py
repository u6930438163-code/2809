import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from build import preflight, read_config, REQUIRED


class KernelPreflightTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.source = self.root / "source"
        self.source.mkdir()
        (self.source / "scripts").mkdir()
        for file in ("Makefile", "Kconfig", "scripts/Kconfig.include"):
            (self.source / file).write_text("# preflight marker\n")
        self.git("init", "--quiet")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "user.name", "Test")
        self.git("add", ".")
        self.git("commit", "-qm", "test fixture")
        self.revision = self.git("rev-parse", "HEAD")
        self.config = self.root / "config"
        self.good = "\n".join(f"CONFIG_{name}=y" for name in REQUIRED) + "\n"
        self.config.write_text(self.good)
        self.output = self.root / "out"

    def tearDown(self):
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.source), *args], text=True).strip()

    def check(self, source=None, commit=None, output=None):
        return preflight(source or self.source, commit or self.revision, self.config, output or self.output)

    def test_exact_clean_source_and_config(self):
        self.assertEqual(self.check()[0], self.source.resolve())
        self.assertFalse(self.output.exists())

    def test_dirty_source_or_moving_revision(self):
        with self.assertRaises(ValueError):
            self.check(commit="HEAD")
        (self.source / "Makefile").write_text("# changed\n")
        with self.assertRaises(ValueError):
            self.check()

    def test_overlapping_existing_and_symlink_paths(self):
        with self.assertRaises(ValueError):
            self.check(output=self.source / "out")
        self.output.mkdir()
        with self.assertRaises(ValueError):
            self.check()
        link = self.root / "link"
        link.symlink_to(self.source)
        with self.assertRaises(ValueError):
            self.check(source=link)

    def test_config_weakening_or_unsafe_value_rejected(self):
        for text in (self.good.replace("CONFIG_SECCOMP=y", "# CONFIG_SECCOMP is not set"),
                     self.good + "CONFIG_MODULE_SIG=y\n",
                     self.good + 'CONFIG_CMDLINE="mitigations=off"\n',
                     self.good + 'CONFIG_INITRAMFS_SOURCE="/tmp/file"\n',
                     self.good + 'CONFIG_LOCALVERSION="$(unsafe)"\n'):
            self.config.write_text(text)
            with self.assertRaises(ValueError):
                read_config(self.config)


if __name__ == "__main__":
    unittest.main()
