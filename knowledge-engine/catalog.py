#!/usr/bin/env python3
"""Offline, explicit, commit-pinned research evidence inventory. No source imports."""
import argparse
import json
import os
import re
import subprocess
from pathlib import Path

SHA = re.compile(r"[0-9a-f]{40}\Z")
OWNER_RE = re.compile(r"[a-zA-Z0-9-]+\Z")
NAME_RE = re.compile(r"[a-zA-Z0-9_.-]+\Z")
COMPONENT = re.compile(r"[a-zA-Z0-9_.-][a-zA-Z0-9_. -]*\Z")
APPROVED_OWNERS = {"u6930438163-code", "Rush47", "mmitek515-netizen", "doe229747-cpu"}
LICENSE_NAMES = ("LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING", "COPYING.md")
SENSITIVE = re.compile(r"(?:^|[./_ -])(?:env|secret|token|creds|credentials|private|chat|transcripts?|history|logs?|memory|keys?|ssh|pem|pfx)(?:$|[./_ -])", re.I)


def git(repo, *args):
    env = {"PATH": os.defpath, "LANG": "C", "GIT_CONFIG_NOSYSTEM": "1",
           "GIT_CONFIG_GLOBAL": os.devnull, "GIT_NO_REPLACE_OBJECTS": "1",
           "GIT_OPTIONAL_LOCKS": "0", "GIT_TERMINAL_PROMPT": "0"}
    result = subprocess.run(["git", "-C", str(repo), "-c", "core.hooksPath=/dev/null",
                             "-c", "core.fsmonitor=false", *args], env=env,
                            stdin=subprocess.DEVNULL, capture_output=True, timeout=8)
    if result.returncode or len(result.stdout) > 65536:
        raise ValueError(f"Git inspection failed or exceeded metadata limit: {args[0]}")
    return result.stdout


def checked_name(path):
    if not isinstance(path, str) or not path or len(path) > 250:
        raise ValueError("Invalid reviewed path")
    parts = path.split("/")
    if any(p in {"", ".", "..", ".git"} or not COMPONENT.fullmatch(p) for p in parts):
        raise ValueError("Reviewed paths must be literal repository-relative files")
    if SENSITIVE.search(path):
        raise ValueError("Sensitive path category denied")
    return path


def checked_commit(repo, revision):
    if not isinstance(revision, str) or not SHA.fullmatch(revision):
        raise ValueError("A full lowercase SHA-1 commit is required")
    if git(repo, "cat-file", "-t", revision) != b"commit\n":
        raise ValueError("Reference must identify a local commit object")
    return revision


def inspect_file(repo, revision, path):
    raw = git(repo, "--literal-pathspecs", "ls-tree", "-z", "-l", revision, "--", path)
    rows = raw.rstrip(b"\0").split(b"\0") if raw else []
    if not rows:
        return None
    if len(rows) != 1:
        raise ValueError("Expected one literal file")
    prefix, name = rows[0].split(b"\t", 1)
    mode, kind, oid, size = prefix.decode("ascii").split()
    if name.decode("utf-8") != path or mode not in {"100644", "100755"} or kind != "blob":
        raise ValueError("Non-regular file refused")
    return {"path": path, "blob": oid, "bytes": int(size)}


def inventory(root, entry):
    required = {"owner", "repository", "checkout", "commit", "reviewed_paths"}
    if not isinstance(entry, dict) or not required <= entry.keys() or entry.keys() - (required | {"base"}):
        raise ValueError("Invalid evidence manifest entry")
    owner, name = entry["owner"], entry["repository"]
    if owner not in APPROVED_OWNERS or not isinstance(name, str) or not NAME_RE.fullmatch(name) or name in {".", ".."}:
        raise ValueError("Repository owner/name not approved")
    directory = entry["checkout"]
    if not isinstance(directory, str) or not NAME_RE.fullmatch(directory) or directory in {".", ".."}:
        raise ValueError("Checkout must be an explicit immediate child under the owner workspace")
    checkout = root / directory
    if checkout.is_symlink() or not checkout.is_dir() or checkout.resolve().parent != root:
        raise ValueError("Checkout escaped the explicit workspace")
    gitdir = checkout / ".git"
    if gitdir.is_symlink() or not gitdir.is_dir():
        raise ValueError("A regular standalone Git checkout is required")
    object_dir = gitdir / "objects"
    if object_dir.is_symlink() or (object_dir / "info" / "alternates").exists():
        raise ValueError("Shared/external Git object storage is not allowed")
    url = git(checkout, "config", "--local", "--no-includes", "--get-all", "remote.origin.url").decode().splitlines()
    expected = f"https://github.com/{owner}/{name}"
    if len(url) != 1 or url[0] not in {expected, expected + ".git"}:
        raise ValueError("Origin does not exactly match the authorized repository")
    commit = checked_commit(checkout, entry["commit"])
    base = checked_commit(checkout, entry["base"]) if "base" in entry else None
    paths = entry["reviewed_paths"]
    if not isinstance(paths, list) or not 1 <= len(paths) <= 64:
        raise ValueError("Choose 1–64 reviewed file paths")
    paths = [checked_name(path) for path in paths]
    if len(set(paths)) != len(paths):
        raise ValueError("Duplicate reviewed path")
    rows = []
    for path in paths:
        current = inspect_file(checkout, commit, path)
        prior = inspect_file(checkout, base, path) if base else None
        if not current and not prior:
            raise ValueError("Reviewed path absent")
        status = "not-compared"
        if base:
            status = "unchanged" if current == prior else ("added" if not prior else ("deleted" if not current else "changed"))
        rows.append({"path": path, "status": status, "at_commit": current, "at_base": prior})
    licenses = [item for name in LICENSE_NAMES if (item := inspect_file(checkout, commit, name))]
    return {"repository": f"{owner}/{name}", "commit": commit, "base": base,
            "license_evidence": licenses, "license_review": "manual-review-required",
            "reviewed_paths": rows, "content_imported": False}


def inside_git(path):
    # Real checkouts have a .git/HEAD, or a .git file (worktrees).
    return any((p / ".git").is_file() or (p / ".git" / "HEAD").is_file()
               for p in [path, *path.parents])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    manifest = args.manifest.resolve(strict=True)
    if args.output.is_symlink():
        raise ValueError("Output symlink is not allowed")
    output = args.output.resolve()
    if inside_git(manifest.parent) or inside_git(output.parent):
        raise ValueError("Private manifests and reports must stay outside Git checkouts")
    if manifest.stat().st_size > 65536:
        raise ValueError("Manifest exceeds 64 KiB")
    entries = json.loads(manifest.read_text())
    if not isinstance(entries, list) or not 1 <= len(entries) <= 16:
        raise ValueError("Manifest must explicitly authorize 1–16 repositories")
    result = {"schema": "bastilla-research-inventory-v1", "verified_by": "local_git_objects",
              "authority": "explicit-owner-selected-checkouts-and-commits",
              "projects": [inventory(root, entry) for entry in entries],
              "imports_enabled": False, "network_used": False}
    # Refuse overwrites, symlinks, and world-readable by default.
    fd = os.open(output, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(fd, "w") as stream:
        json.dump(result, stream, indent=2)
        stream.write("\n")


if __name__ == "__main__":
    main()
