#!/usr/bin/env python3
"""Build a CycloneDX package inventory and audit Debian source versions."""
import argparse
import csv
import json
import subprocess
from pathlib import Path
from urllib.parse import quote

COLUMNS = ["binary_package", "version", "source_package", "source_version"]


def evaluate(rows, tracker, release, version_lt):
    components, findings = [], []
    for row in rows:
        binary, version, source, source_version = (row[k] for k in COLUMNS)
        if not all((binary, version, source, source_version)):
            raise ValueError("Incomplete package row")
        purl = f"pkg:deb/debian/{quote(binary, safe='')}@{quote(version, safe='')}"
        components.append({"type": "library", "name": binary, "version": version,
                           "purl": purl, "bom-ref": purl, "properties": [
                               {"name": "debian:sourcePackage", "value": source},
                               {"name": "debian:sourceVersion", "value": source_version}]})
        for identifier, advisory in tracker.get(source, {}).items():
            if not identifier.startswith("CVE-"):
                continue
            entry = advisory.get("releases", {}).get(release)
            if not entry or entry["status"] in ("undetermined", "not-affected"):
                continue
            fixed = entry.get("fixed_version")
            if entry["status"] == "open" or (
                entry["status"] == "resolved" and fixed and fixed != "0"
                and version_lt(source_version, fixed)
            ):
                findings.append({"id": identifier, "binary": binary, "source": source,
                                 "version": source_version, "fixed": fixed,
                                 "urgency": entry.get("urgency", "unknown")})
    if not components:
        raise ValueError("Empty inventory")
    if len({c["bom-ref"] for c in components}) != len(components):
        raise ValueError("Duplicate component identity")
    return components, findings


def debian_lt(version, fixed):
    result = subprocess.run(["dpkg", "--compare-versions", version, "lt", fixed], check=False)
    if result.returncode not in (0, 1):
        raise ValueError("Invalid Debian version")
    return result.returncode == 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", type=Path)
    parser.add_argument("tracker", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    with args.inventory.open(newline="") as stream:
        reader = csv.DictReader(stream, delimiter="\t")
        if reader.fieldnames != COLUMNS:
            raise ValueError("Unexpected TSV header")
        rows = list(reader)
    tracker = json.loads(args.tracker.read_text())
    if not isinstance(tracker, dict) or not any("trixie" in advisory.get("releases", {})
            for entries in tracker.values() for advisory in entries.values()):
        raise ValueError("Debian Trixie tracker data missing")
    components, findings = evaluate(rows, tracker, "trixie", debian_lt)
    blocking = [f for f in findings if f["urgency"] in {"critical", "high"}]
    (args.output / "sbom.cdx.json").write_text(json.dumps({
        "bomFormat": "CycloneDX", "specVersion": "1.5", "version": 1,
        "components": components}, indent=2) + "\n")
    (args.output / "debian-cve.json").write_text(json.dumps({
        "source": "https://security-tracker.debian.org/tracker/data/json",
        "release": "trixie", "packageCount": len(components), "findings": findings,
        "blockingCount": len(blocking)}, indent=2) + "\n")
    print(f"{len(components)} Debian packages; {len(findings)} CVE matches; {len(blocking)} blocking.")
    return bool(blocking)


if __name__ == "__main__":
    raise SystemExit(main())
