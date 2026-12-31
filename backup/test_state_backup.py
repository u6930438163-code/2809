"""Integration tests for the actual CLI, with real SQLite WAL files and corruption."""
import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

TOOL = Path(__file__).with_name("state_backup.py")


class BackupCliTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.source = self.root / "source"
        self.source.mkdir()
        (self.source / "empty").mkdir()
        (self.source / "nested").mkdir()
        (self.source / "nested" / "report.txt").write_text("Zażółć gęślą jaźń", encoding="utf-8")
        self.snapshot = self.root / "snapshot"
        self.recovered = self.root / "recovered"
        self.db = sqlite3.connect(self.source / "bastilla-state.db")
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA wal_autocheckpoint=0")
        self.db.execute("CREATE TABLE state(message TEXT)")
        self.db.execute("INSERT INTO state VALUES ('committed only in WAL')")
        self.db.commit()
        self.assertGreater((self.source / "bastilla-state.db-wal").stat().st_size, 0)
        # Another DB must also survive; extension is irrelevant when the SQLite header exists.
        db = sqlite3.connect(self.source / "nested" / "index.data")
        db.execute("CREATE TABLE index_info(value INTEGER)")
        db.execute("INSERT INTO index_info VALUES (42)")
        db.commit()
        db.close()

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def run_cli(self, *args, success=True):
        result = subprocess.run([sys.executable, str(TOOL), *map(str, args)], capture_output=True, text=True, timeout=30)
        if success:
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)
        self.assertNotEqual(result.returncode, 0, result.stdout)
        return result

    def snapshot_source(self):
        return self.run_cli("backup", "--source", self.source, "--destination", self.snapshot)

    def test_wal_consistent_round_trip_and_dry_run(self):
        dry = self.run_cli("backup", "--source", self.source, "--destination", self.snapshot, "--dry-run")
        self.assertEqual(dry["status"], "DRY_RUN")
        self.assertEqual(dry["sqliteDatabases"], 2)
        self.assertFalse(self.snapshot.exists())
        # Open main file alone: its snapshot pre-WAL cannot contain the live committed row.
        alone = sqlite3.connect((self.source / "bastilla-state.db").as_uri()+"?mode=ro&immutable=1", uri=True)
        try:
            try:
                self.assertNotEqual(alone.execute("SELECT message FROM state").fetchall(), [("committed only in WAL",)])
            except sqlite3.OperationalError as exc:
                self.assertIn("no such table", str(exc))
        finally:
            alone.close()
        result = self.snapshot_source()
        self.assertEqual(result["status"], "BACKUP_VERIFIED")
        self.assertEqual(result["sqliteDatabases"], 2)
        self.assertEqual(result["files"], 3)
        manifest_hash = hashlib.sha256((self.snapshot / "manifest.json").read_bytes()).hexdigest()
        self.assertEqual(result["manifestSha256"], manifest_hash)
        self.assertFalse((self.snapshot / "files" / "bastilla-state.db-wal").exists())
        self.assertFalse((self.snapshot / "files" / "bastilla-state.db-shm").exists())
        self.assertEqual((self.snapshot.stat().st_mode & 0o777), 0o700)
        self.assertEqual(((self.snapshot / "files" / "nested" / "report.txt").stat().st_mode & 0o777), 0o600)
        # A later commit is deliberately NOT part of the backup.
        self.db.execute("INSERT INTO state VALUES ('later')")
        self.db.commit()
        self.assertEqual(self.run_cli("verify", "--backup", self.snapshot, "--manifest-sha256", manifest_hash)["status"], "BACKUP_VERIFIED")
        self.assertEqual(self.run_cli("restore", "--backup", self.snapshot, "--destination", self.recovered, "--dry-run")["status"], "DRY_RUN_RESTORE_VERIFIED")
        self.assertFalse(self.recovered.exists())
        self.assertEqual(self.run_cli("restore", "--backup", self.snapshot, "--destination", self.recovered, "--manifest-sha256", manifest_hash)["status"], "RESTORE_VERIFIED")
        recovered = sqlite3.connect(self.recovered / "bastilla-state.db")
        try:
            self.assertEqual(recovered.execute("SELECT message FROM state").fetchall(), [("committed only in WAL",)])
        finally:
            recovered.close()
        index = sqlite3.connect(self.recovered / "nested" / "index.data")
        try:
            self.assertEqual(index.execute("SELECT value FROM index_info").fetchone(), (42,))
        finally:
            index.close()
        self.assertEqual((self.recovered / "nested" / "report.txt").read_text(), "Zażółć gęślą jaźń")
        self.assertTrue((self.recovered / "empty").is_dir())
        self.assertEqual(self.db.execute("SELECT count(*) FROM state").fetchone(), (2,))

    def test_existing_destinations_and_overlap_are_never_replaced(self):
        self.snapshot.mkdir()
        marker = self.snapshot / "untouched"
        marker.write_text("owner data")
        self.run_cli("backup","--source",self.source,"--destination",self.snapshot,success=False)
        self.assertEqual(marker.read_text(), "owner data")
        self.run_cli("backup","--source",self.source,"--destination",self.source/"inside",success=False)
        self.assertFalse((self.source/"inside").exists())
        self.snapshot = self.root/"fresh"
        self.snapshot_source()
        self.recovered.mkdir()
        restore_marker = self.recovered/"owner-data"
        restore_marker.write_text("keep")
        self.run_cli("restore","--backup",self.snapshot,"--destination",self.recovered,success=False)
        self.assertEqual(restore_marker.read_text(), "keep")

    def test_corruption_and_wrong_digest_rejected_before_destination_creation(self):
        self.snapshot_source()
        self.run_cli("verify", "--backup", self.snapshot, "--manifest-sha256", "0"*64, success=False)
        (self.snapshot/"files"/"nested"/"report.txt").write_text("tampered")
        self.run_cli("verify", "--backup", self.snapshot, success=False)
        self.run_cli("restore", "--backup", self.snapshot, "--destination", self.recovered, success=False)
        self.assertFalse(self.recovered.exists())

    def test_symlinks_orphan_sidecars_and_fake_database_rejected(self):
        link = self.source/"unsafe"
        link.symlink_to(self.root/"unrelated")
        self.run_cli("backup","--source",self.source,"--destination",self.snapshot,success=False)
        self.assertFalse(self.snapshot.exists())
        link.unlink()
        (self.source/"orphan.db-wal").touch()
        self.run_cli("backup","--source",self.source,"--destination",self.snapshot,success=False)
        self.assertFalse(self.snapshot.exists())
        (self.source/"orphan.db-wal").unlink()
        (self.source/"bad.sqlite").write_text("not a database")
        self.run_cli("backup","--source",self.source,"--destination",self.snapshot,success=False)
        self.assertFalse(self.snapshot.exists())

    def test_manifest_path_traversal_and_extra_files_rejected(self):
        self.snapshot_source()
        manifest_path = self.snapshot / "manifest.json"
        original = manifest_path.read_bytes()
        manifest = json.loads(original)
        manifest["files"][0]["path"] = "../outside"
        manifest_path.write_text(json.dumps(manifest))
        self.run_cli("restore", "--backup", self.snapshot, "--destination", self.recovered, success=False)
        self.assertFalse(self.recovered.exists())
        manifest_path.write_bytes(original)
        (self.snapshot/"files"/"extra").write_text("untracked")
        self.run_cli("verify", "--backup", self.snapshot, success=False)

    def test_verified_backup_must_not_include_links_or_sidecars(self):
        self.snapshot_source()
        target = self.snapshot / "files" / "nested" / "report.txt"
        target.unlink()
        target.symlink_to(self.source/"nested"/"report.txt")
        self.run_cli("restore", "--backup", self.snapshot, "--destination", self.recovered, success=False)
        self.assertFalse(self.recovered.exists())


if __name__ == "__main__":
    unittest.main()
