#!/usr/bin/env python3
"""Verify the bounded evidence embedded by the disposable target APT hook."""
import json
import re
import sys
from pathlib import Path


def validate(text):
    if len(text) > 2048:
        raise ValueError("Oversized APT proof")
    fields = {}
    for line in text.splitlines():
        key, sep, value = line.partition("=")
        if not sep or key in fields:
            raise ValueError("Malformed APT proof")
        fields[key] = value
    expected = {"schema": "BASTILLA_TARGET_APT_V1", "target": "debian-13-trixie-chroot",
                "sources": "trixie,trixie-updates,trixie-security", "update": "success",
                "upgrade": "success-no-removals"}
    counts = ("package_before_count", "package_after_count", "updated_installed_versions",
              "pending_regular_upgrades", "not_upgraded_after")
    hashes = ("before_sha256", "after_sha256")
    if set(fields) != set(expected) | set(counts) | set(hashes):
        raise ValueError("Unexpected APT proof fields")
    if any(fields[k] != v for k, v in expected.items()):
        raise ValueError("APT proof target or result mismatch")
    for key in counts:
        if not re.fullmatch(r"[0-9]{1,8}", fields[key]):
            raise ValueError("Invalid APT count")
        fields[key] = int(fields[key])
    for key in hashes:
        if not re.fullmatch(r"[0-9a-f]{64}", fields[key]):
            raise ValueError("Invalid APT inventory hash")
    if (fields["package_before_count"] < 100
            or fields["package_after_count"] < fields["package_before_count"]
            or fields["updated_installed_versions"] > fields["package_before_count"]):
        raise ValueError("Inconsistent APT package count")
    return fields


if __name__ == "__main__":
    print(json.dumps(validate(Path(sys.argv[1]).read_text()), sort_keys=True))
