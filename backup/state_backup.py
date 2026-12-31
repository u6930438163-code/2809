#!/usr/bin/env python3
"""Private, non-destructive SYSTEM 2810 state backup, verification and recovery.

Only explicit source directories are processed. No environment secrets are accessed,
no server is stopped, no network is used, and existing paths are never replaced.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import sqlite3
import stat
import sys
import time
from datetime import datetime, timezone

FORMAT = "system2810-state-backup-v1"
SQLITE_HEADER = b"SQLite format 3\x00"
MANIFEST_LIMIT = 32 * 1024 * 1024
ENTRY_LIMIT = 100_000
CHUNK = 1024 * 1024
SIDE_SUFFIXES = ("-wal", "-shm", "-journal")
SQLITE_EXTENSIONS = {".db", ".sqlite", ".sqlite3"}


class BackupError(Exception):
    pass


def fail(message: str):
    raise BackupError(message)


def directory(path: Path) -> Path:
    path = path.expanduser().absolute()
    if not stat.S_ISDIR(path.lstat().st_mode):
        fail("Expected a real directory, not a symlink or special file.")
    return path.resolve(strict=True)


def validate_new_destination(raw: Path, source: Path) -> Path:
    raw = raw.expanduser().absolute()
    if not raw.name or raw.name in {".", ".."}:
        fail("Destination must be a new named directory.")
    parent = directory(raw.parent)
    target = parent / raw.name
    if target == source or target.is_relative_to(source) or source.is_relative_to(target):
        fail("Source and destination trees must not overlap.")
    if os.path.lexists(target):
        fail("Destination already exists. Choose a new path; no overwrite is supported.")
    return target


def rel_name(name: str) -> str:
    if (not isinstance(name, str) or not name or "\\" in name or "\x00" in name
            or any(ord(char) < 32 for char in name)):
        fail("Invalid manifest or filesystem path.")
    path = PurePosixPath(name)
    if path.is_absolute() or any(piece in {"", ".", ".."} for piece in name.split("/")) or path.as_posix() != name:
        fail("Unsafe relative path.")
    return name


def scan(root: Path) -> tuple[set[str], set[str]]:
    dirs: set[str] = set()
    files: set[str] = set()

    def visit(folder: Path, prefix: str = ""):
        with os.scandir(folder) as listing:
            for entry in listing:
                name = rel_name(f"{prefix}/{entry.name}" if prefix else entry.name)
                st = entry.stat(follow_symlinks=False)
                if stat.S_ISDIR(st.st_mode):
                    dirs.add(name)
                    visit(Path(entry.path), name)
                elif stat.S_ISREG(st.st_mode):
                    files.add(name)
                else:
                    fail("Symlink, device, socket or another non-regular file in source tree.")
                if len(dirs) + len(files) > ENTRY_LIMIT:
                    fail("Source tree exceeds entry limit.")

    visit(root)
    return dirs, files


def regular_read(path: Path):
    # Disallow symlink targets and special files at open time too.
    if path.resolve(strict=True) != path:
        fail("Unexpected symlink in path.")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            fail("Expected a regular file.")
        return os.fdopen(fd, "rb")
    except BaseException:
        os.close(fd)
        raise


def create_private(path: Path):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    return os.fdopen(fd, "wb")


def signature(st: os.stat_result) -> tuple[int, int, int, int, int]:
    return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns


def hash_file(path: Path, output: Path | None = None) -> tuple[str, int]:
    digest = hashlib.sha256()
    size = 0
    with regular_read(path) as src:
        before = os.fstat(src.fileno())
        if output is None:
            while chunk := src.read(CHUNK):
                digest.update(chunk)
                size += len(chunk)
        else:
            with create_private(output) as dst:
                while chunk := src.read(CHUNK):
                    digest.update(chunk)
                    size += len(chunk)
                    dst.write(chunk)
                dst.flush()
                os.fsync(dst.fileno())
        after = os.fstat(src.fileno())
        if signature(before) != signature(after) or signature(after) != signature(path.lstat()) or after.st_size != size:
            fail("A file changed while being copied/verified. Quiesce the backend and retry.")
    return digest.hexdigest(), size


def classify(root: Path, files: set[str]) -> dict[str, str]:
    candidates = {name for name in files if not name.endswith(SIDE_SUFFIXES)}
    kinds = {}
    for name in sorted(candidates):
        path = root / name
        with regular_read(path) as stream:
            header = stream.read(len(SQLITE_HEADER))
        kind = "sqlite" if header == SQLITE_HEADER else "file"
        if kind == "file" and path.suffix.lower() in SQLITE_EXTENSIONS:
            fail("A database-named file has no SQLite header. Refusing an inconsistent raw database copy.")
        kinds[name] = kind
    # SQLite's sidecars belong to its database; never restore a raw WAL or SHM.
    for sidecar in files - candidates:
        suffix = next(s for s in SIDE_SUFFIXES if sidecar.endswith(s))
        if kinds.get(sidecar[:-len(suffix)]) != "sqlite":
            fail("Orphan or unexpected database sidecar; investigate source before backup.")
    return kinds


def check_db(path: Path):
    if path.resolve(strict=True) != path:
        fail("Unexpected symlink in SQLite database.")
    db = sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)
    try:
        rows = [row[0] for row in db.execute("PRAGMA integrity_check")]
        if rows != ["ok"]:
            fail("SQLite integrity check failed.")
    finally:
        db.close()


def backup_db(source: Path, target: Path, seconds: int):
    if source.resolve(strict=True) != source:
        fail("Unexpected symlink in source database.")
    start = time.monotonic()

    def progress(_status: int, _remaining: int, _total: int):
        if time.monotonic() - start > seconds:
            fail("SQLite online snapshot exceeded its time limit.")

    # Exclusive creation before sqlite3 opens it. The source must NOT use
    # immutable=1: a live SQLite WAL may contain committed, uncheckpointed rows.
    with create_private(target):
        pass
    src = sqlite3.connect(source.as_uri() + "?mode=ro", uri=True, timeout=min(seconds, 5))
    try:
        dst = sqlite3.connect(target, timeout=min(seconds, 5))
        try:
            src.execute("PRAGMA query_only=ON")
            src.backup(dst, pages=128, progress=progress, sleep=0.1)
            if dst.execute("PRAGMA journal_mode=DELETE").fetchone()[0].lower() != "delete":
                fail("Could not normalize snapshot journal mode.")
            dst.commit()
        finally:
            dst.close()
    finally:
        src.close()
    if any(os.path.lexists(str(target) + suffix) for suffix in SIDE_SUFFIXES):
        fail("Snapshot has a residual SQLite sidecar.")
    check_db(target)
    with regular_read(target) as snapshot:
        os.fsync(snapshot.fileno())


def mkdirs(root: Path, dirs: set[str]):
    root.mkdir(mode=0o700)
    for name in sorted(dirs, key=lambda p: (p.count("/"), p)):
        (root / name).mkdir(mode=0o700)


def summarize(manifest: dict, digest: str | None = None) -> dict:
    summary = {
        "files": len(manifest["files"]),
        "directories": len(manifest["directories"]),
        "sqliteDatabases": sum(e["kind"] == "sqlite" for e in manifest["files"]),
        "bytes": sum(e["size"] for e in manifest["files"]),
    }
    if digest is not None:
        summary["manifestSha256"] = digest
    return summary


def make_backup(source_path: Path, target_path: Path, dry_run: bool = False, seconds: int = 300) -> dict:
    source = directory(source_path)
    target = validate_new_destination(target_path, source)
    dirs, all_files = scan(source)
    kinds = classify(source, all_files)
    if dry_run:
        return {
            "status": "DRY_RUN", "files": len(kinds), "directories": len(dirs),
            "sqliteDatabases": sum(k == "sqlite" for k in kinds.values()),
            "excludedSqliteSidecars": len(all_files) - len(kinds),
        }
    # The backup is incomplete and unrestorable until the manifest appears.
    target.mkdir(mode=0o700)
    payload = target / "files"
    mkdirs(payload, dirs)
    records = []
    for name, kind in kinds.items():
        src = source / name
        dst = payload / name
        if kind == "sqlite":
            backup_db(src, dst, seconds)
            digest, size = hash_file(dst)
        else:
            digest, size = hash_file(src, dst)
        records.append({"path": name, "kind": kind, "size": size, "sha256": digest})
    final_dirs, final_files = scan(source)
    if final_dirs != dirs or set(classify(source, final_files)) != set(kinds):
        fail("Source inventory changed; incomplete backup left untouched.")
    if scan(payload) != (dirs, set(kinds)):
        fail("Snapshot payload inventory differs from plan.")
    manifest = {
        "format": FORMAT,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "sqliteMethod": "sqlite3-online-backup",
        "directories": sorted(dirs),
        "files": records,
    }
    encoded = (json.dumps(manifest, ensure_ascii=True, indent=2, sort_keys=True) + "\n").encode()
    if len(encoded) > MANIFEST_LIMIT:
        fail("Backup manifest exceeds size limit.")
    # Exclusive creation, last step. A partial manifest is rejected by verify.
    with create_private(target / "manifest.json") as stream:
        stream.write(encoded)
        stream.flush()
        os.fsync(stream.fileno())
    # Validate exactly the same workflow used by restore before reporting success.
    return {"status": "BACKUP_VERIFIED", **verify_backup(target)}


def no_duplicate_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            fail("Manifest contains duplicate object keys.")
        result[key] = value
    return result


def read_manifest(backup: Path, expected_digest: str | None = None) -> tuple[dict, str]:
    if {entry.name for entry in backup.iterdir()} != {"manifest.json", "files"}:
        fail("Backup missing manifest or contains unexpected top-level entries.")
    with regular_read(backup / "manifest.json") as stream:
        encoded = stream.read(MANIFEST_LIMIT + 1)
    if len(encoded) > MANIFEST_LIMIT:
        fail("Backup manifest exceeds size limit.")
    digest = hashlib.sha256(encoded).hexdigest()
    if expected_digest is not None and (not re.fullmatch(r"[a-fA-F0-9]{64}", expected_digest) or digest != expected_digest.lower()):
        fail("Manifest SHA-256 does not match the operator's trusted digest.")
    manifest = json.loads(encoded, object_pairs_hook=no_duplicate_keys)
    if (not isinstance(manifest, dict)
            or set(manifest) != {"format", "createdAt", "sqliteMethod", "directories", "files"}
            or manifest["format"] != FORMAT
            or manifest["sqliteMethod"] != "sqlite3-online-backup"
            or not isinstance(manifest["createdAt"], str)
            or not isinstance(manifest["directories"], list)
            or not isinstance(manifest["files"], list)
            or len(manifest["directories"]) + len(manifest["files"]) > ENTRY_LIMIT):
        fail("Unsupported or invalid backup manifest.")
    dirs = set()
    for name in manifest["directories"]:
        if not isinstance(name, str):
            fail("Invalid directory path.")
        name = rel_name(name)
        if name in dirs:
            fail("Duplicate directory path in manifest.")
        dirs.add(name)
    files = set()
    for entry in manifest["files"]:
        if (not isinstance(entry, dict) or set(entry) != {"path", "kind", "size", "sha256"}
                or not isinstance(entry["path"], str)
                or entry["kind"] not in ("sqlite", "file")
                or type(entry["size"]) is not int or entry["size"] < 0
                or not isinstance(entry["sha256"], str)
                or not re.fullmatch(r"[a-f0-9]{64}", entry["sha256"])):
            fail("Invalid file entry in manifest.")
        name = rel_name(entry["path"])
        if name in files or name in dirs or name.endswith(SIDE_SUFFIXES):
            fail("Duplicate file, conflicting type or sidecar in manifest.")
        files.add(name)
    for name in dirs | files:
        for parent in PurePosixPath(name).parents:
            if str(parent) != "." and str(parent) not in dirs:
                fail("Missing parent directory in manifest.")
    return manifest, digest


def verify_tree(root: Path, manifest: dict):
    dirs, files = scan(root)
    entries = manifest["files"]
    if dirs != set(manifest["directories"]) or files != {e["path"] for e in entries}:
        fail("Backup inventory differs from manifest (missing or unexpected path).")
    # Check every byte's hash as well as schema-defined SQLite integrity.
    for entry in entries:
        path = root / entry["path"]
        digest, size = hash_file(path)
        if digest != entry["sha256"] or size != entry["size"]:
            fail("Backup checksum mismatch.")
        with regular_read(path) as stream:
            sqlite_magic = stream.read(len(SQLITE_HEADER)) == SQLITE_HEADER
        if sqlite_magic != (entry["kind"] == "sqlite"):
            fail("Backup database kind does not match actual file.")
        if not sqlite_magic and path.suffix.lower() in SQLITE_EXTENSIONS:
            fail("Backup contains database-named file without SQLite header.")
        if sqlite_magic:
            check_db(path)
    if scan(root) != (dirs, files):
        fail("Backup changed during verification.")


def verify_backup(path: Path, expected_digest: str | None = None) -> dict:
    backup = directory(path)
    manifest, digest = read_manifest(backup, expected_digest)
    payload = directory(backup / "files")
    verify_tree(payload, manifest)
    return summarize(manifest, digest)


def restore_backup(path: Path, destination_path: Path, dry_run: bool = False, expected_digest: str | None = None) -> dict:
    backup = directory(path)
    destination = validate_new_destination(destination_path, backup)
    manifest, digest = read_manifest(backup, expected_digest)
    payload = directory(backup / "files")
    verify_tree(payload, manifest)
    if dry_run:
        return {"status": "DRY_RUN_RESTORE_VERIFIED", **summarize(manifest, digest)}
    # Never overwrite the current application data. Copy into a fresh path.
    mkdirs(destination, set(manifest["directories"]))
    for entry in manifest["files"]:
        copied_digest, copied_size = hash_file(payload / entry["path"], destination / entry["path"])
        if copied_digest != entry["sha256"] or copied_size != entry["size"]:
            fail("Snapshot changed while restoring; destination remains incomplete and must not be activated.")
    verify_tree(destination, manifest)
    return {"status": "RESTORE_VERIFIED", **summarize(manifest, digest)}


def main() -> int:
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    backup = commands.add_parser("backup", help="Snapshot into a new private directory")
    backup.add_argument("--source", required=True, type=Path)
    backup.add_argument("--destination", required=True, type=Path)
    backup.add_argument("--dry-run", action="store_true")
    backup.add_argument("--sqlite-timeout", type=int, default=300, metavar="SECONDS")
    verify = commands.add_parser("verify", help="Verify manifest, SHA-256 and SQLite integrity read-only")
    verify.add_argument("--backup", required=True, type=Path)
    verify.add_argument("--manifest-sha256")
    restore = commands.add_parser("restore", help="Restore only to a new private directory")
    restore.add_argument("--backup", required=True, type=Path)
    restore.add_argument("--destination", required=True, type=Path)
    restore.add_argument("--manifest-sha256")
    restore.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    try:
        if args.command == "backup":
            if not 1 <= args.sqlite_timeout <= 3600:
                fail("SQLite timeout must be from 1 to 3600 seconds.")
            result = make_backup(args.source, args.destination, args.dry_run, args.sqlite_timeout)
        elif args.command == "verify":
            result = {"status": "BACKUP_VERIFIED", **verify_backup(args.backup, args.manifest_sha256)}
        else:
            result = restore_backup(args.backup, args.destination, args.dry_run, args.manifest_sha256)
        print(json.dumps(result, indent=2))
        return 0
    except (BackupError, OSError, sqlite3.Error, ValueError, RecursionError) as error:
        # Never delete files after failure; operator can diagnose or select a
        # different directory. No raw file contents or SQLite queries logged.
        print(f"FAILED: {error}. No existing data was intentionally replaced. Do not activate incomplete output.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
