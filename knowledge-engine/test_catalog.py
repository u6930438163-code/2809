import os
import subprocess
import tempfile
import unittest
from pathlib import Path

from catalog import inventory


class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.repo = self.root / "project"
        self.repo.mkdir()
        self.git("init", "--quiet")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "user.name", "Test")
        self.git("config", "remote.origin.url", "https://github.com/Rush47/Project_cyberlife.git")
        (self.repo / "LICENSE").write_text("Example license requiring review")
        (self.repo / "engine.py").write_text("print('one')\n")
        self.git("add", "LICENSE", "engine.py")
        self.git("commit", "-qm", "base")
        base = self.git("rev-parse", "HEAD")
        (self.repo / "engine.py").write_text("print('two')\n")
        self.git("commit", "-qam", "second")
        self.entry = dict(owner="Rush47", repository="Project_cyberlife", checkout="project",
                          commit=self.git("rev-parse", "HEAD"), base=base, reviewed_paths=["engine.py"])

    def tearDown(self):
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.repo), *args], text=True).strip()

    def test_pinned_inventory_diff_and_license_caution(self):
        evidence = inventory(self.root, self.entry)
        self.assertEqual(evidence["reviewed_paths"][0]["status"], "changed")
        self.assertEqual(evidence["license_evidence"][0]["path"], "LICENSE")
        self.assertEqual(evidence["license_review"], "manual-review-required")
        self.assertFalse(evidence["content_imported"])
        self.assertNotIn("print", str(evidence))

    def test_reject_moving_reference_or_wrong_origin(self):
        for patch in ({"commit": "HEAD"}, {"owner": "outsider"}, {"repository": "Mitek_1"}):
            with self.assertRaises(ValueError):
                inventory(self.root, dict(self.entry, **patch))

    def test_reject_secrets_traversal_and_globs(self):
        for path in (".env", "../engine.py", "private/notes.txt", "engine*"):
            with self.assertRaises(ValueError):
                inventory(self.root, dict(self.entry, reviewed_paths=[path]))

    def test_reject_symlink_checkout_and_blob(self):
        (self.root / "linked").symlink_to(self.repo)
        with self.assertRaises(ValueError):
            inventory(self.root, dict(self.entry, checkout="linked"))
        (self.repo / "link").symlink_to("/etc/passwd")
        self.git("add", "link")
        self.git("commit", "-qm", "symlink")
        with self.assertRaises(ValueError):
            inventory(self.root, dict(self.entry, commit=self.git("rev-parse", "HEAD"), reviewed_paths=["link"]))


if __name__ == "__main__":
    unittest.main()
