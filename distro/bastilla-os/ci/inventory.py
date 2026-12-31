#!/usr/bin/env python3
"""Build a CycloneDX package inventory and audit Debian source versions."""
import argparse
import csv
import hashlib
import json
import re
import subprocess
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote

COLUMNS = ["binary_package", "version", "source_package", "source_version"]
TRACKER = "https://security-tracker.debian.org/tracker/data/json"
SEVERITIES = ("critical", "high", "medium", "low", "unimportant", "unknown")
UNSUPPORTED = {"unsupported", "end-of-life", "end of life", "eol"}


def normalize_urgency(value):
    """Recognize Debian urgency with historical ** marker; preserve raw elsewhere."""
    if not isinstance(value, str):
        return "unknown"
    name = value.strip().lower()
    m = re.fullmatch(r"(critical|high|medium|low|unimportant)(?:\s*\*+)?", name)
    return m.group(1) if m else "unknown"


def classify(entry, source_version, version_lt):
    if not isinstance(entry, dict):
        return "no-release-claim"
    status = entry.get("status", "")
    urgency = normalize_urgency(entry.get("urgency"))
    if (str(status).lower() in UNSUPPORTED or str(entry.get("urgency", "")).lower() in UNSUPPORTED
            or str(entry.get("nodsa_reason", "")).lower() in UNSUPPORTED):
        return "unsupported"
    if status == "not-affected" or (status == "resolved" and entry.get("fixed_version") == "0"):
        return "not-affected"
    if status not in {"open", "resolved"}:
        return "undetermined"
    fixed = entry.get("fixed_version")
    if status == "resolved" and not fixed:
        return "undetermined"
    if fixed == "0":
        return "undetermined"  # inconsistent with open status, do not infer safety
    if fixed:
        if not isinstance(fixed, str):
            return "undetermined"
        if not version_lt(source_version, fixed):
            return "fixed-at-installed-version"
    if urgency == "unimportant":
        return "debian-unimportant"  # retained, not evidence that shipped binaries are affected
    return "affected"


def evaluate(rows, tracker, release, version_lt):
    """Return one SBOM entry per binary and one assessment per CVE/source version."""
    components = []
    groups = defaultdict(list)
    for row in rows:
        binary, version, source, source_version = (row[k] for k in COLUMNS)
        if not all((binary, version, source, source_version)):
            raise ValueError("Incomplete package row")
        purl = f"pkg:deb/debian/{quote(binary, safe='')}@{quote(version, safe='')}"
        components.append({"type": "library", "name": binary, "version": version,
                           "purl": purl, "bom-ref": purl, "properties": [
                               {"name": "debian:sourcePackage", "value": source},
                               {"name": "debian:sourceVersion", "value": source_version}]})
        groups[source, source_version].append({"name": binary, "version": version})
    if not components:
        raise ValueError("Empty inventory")
    if len({c["bom-ref"] for c in components}) != len(components):
        raise ValueError("Duplicate component identity")
    assessments, coverage = [], []
    for (source, source_version), binaries in sorted(groups.items()):
        binaries = sorted(binaries, key=lambda x: (x["name"], x["version"]))
        advisories = tracker.get(source, {})
        cve_count, release_claims = 0, 0
        for identifier, advisory in sorted(advisories.items()):
            if not re.fullmatch(r"CVE-\d{4}-\d{4,}", identifier):
                continue
            cve_count += 1
            entry = advisory.get("releases", {}).get(release)
            release_claims += entry is not None
            classification = classify(entry, source_version, version_lt)
            entry = entry if isinstance(entry, dict) else {}
            assessments.append({"id": identifier, "source": source, "version": source_version,
                                "binaries": binaries, "classification": classification,
                                "status": entry.get("status"), "fixed": entry.get("fixed_version"),
                                "urgency": normalize_urgency(entry.get("urgency")),
                                "rawUrgency": entry.get("urgency"),
                                "nodsaReason": entry.get("nodsa_reason"),
                                "nodsa": entry.get("nodsa")})
        coverage.append({"source": source, "version": source_version, "binaryCount": len(binaries),
                         "trackerSourcePresent": source in tracker, "cveEntries": cve_count,
                         "releaseClaims": release_claims})
    return sorted(components, key=lambda c: c["bom-ref"]), assessments, coverage


@lru_cache(maxsize=131072)
def debian_lt(version, fixed):
    for value in (version, fixed):
        result = subprocess.run(["dpkg", "--validate-version", value], check=False,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if result.returncode:
            raise ValueError("Invalid Debian version")
    result = subprocess.run(["dpkg", "--compare-versions", version, "lt", fixed], check=False)
    if result.returncode not in (0, 1):
        raise ValueError("Invalid Debian version comparison")
    return result.returncode == 0


def summarized(components, assessments, coverage):
    affected = [f for f in assessments if f["classification"] == "affected"]
    # Also block explicit high/critical uncertainty rather than declare the image clean.
    unresolved = [f for f in assessments if f["classification"] in {"undetermined", "unsupported"}]
    blocking = [f for f in affected + unresolved if f["urgency"] in {"critical", "high"}]
    classifications = Counter(f["classification"] for f in assessments)
    severity = Counter(f["urgency"] for f in affected)
    flags = {
        "affectedUnknownUrgency": severity["unknown"],
        "undetermined": classifications["undetermined"],
        "unsupported": classifications["unsupported"],
        "noReleaseClaim": classifications["no-release-claim"],
        "sourceVersionsWithoutTrackerEntry": sum(not c["trackerSourcePresent"] for c in coverage),
        "sourcesWithoutReleaseClaims": sum(not c["releaseClaims"] for c in coverage),
    }
    return {
        "packageCount": len(components), "sourceVersionCount": len(coverage),
        "uniqueCveIds": len({f["id"] for f in assessments}),
        "assessedCveSourceVersions": len(assessments),
        "classifications": dict(sorted(classifications.items())),
        "affectedByUrgency": {name: severity[name] for name in SEVERITIES},
        "affectedUniqueCveIds": len({f["id"] for f in affected}),
        "blockingCount": len(blocking), "blockingFindings": blocking, "redFlags": flags,
        "releaseGate": "blocked" if blocking else ("passed-with-review-flags" if any(flags.values()) else "passed"),
    }, affected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", type=Path)
    parser.add_argument("tracker", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    inventory_bytes = args.inventory.read_bytes()
    with args.inventory.open(newline="") as stream:
        reader = csv.DictReader(stream, delimiter="\t")
        if reader.fieldnames != COLUMNS:
            raise ValueError("Unexpected TSV header")
        rows = list(reader)
    tracker_bytes = args.tracker.read_bytes()
    tracker = json.loads(tracker_bytes)
    if not isinstance(tracker, dict) or not any("trixie" in advisory.get("releases", {})
            for entries in tracker.values() for advisory in entries.values()):
        raise ValueError("Debian Trixie tracker data missing")
    components, assessments, coverage = evaluate(rows, tracker, "trixie", debian_lt)
    summary, affected = summarized(components, assessments, coverage)
    (args.output / "sbom.cdx.json").write_text(json.dumps({
        "bomFormat": "CycloneDX", "specVersion": "1.5", "version": 1,
        "components": components}, indent=2) + "\n")
    (args.output / "debian-cve.json").write_text(json.dumps({
        "schemaVersion": 2, "source": TRACKER, "release": "trixie",
        "trackerSha256": hashlib.sha256(tracker_bytes).hexdigest(),
        "inventorySha256": hashlib.sha256(inventory_bytes).hexdigest(),
        **summary, "findings": affected, "assessments": assessments, "coverage": coverage,
        "scope": "Debian source-version matches, not binary exploitability or end-of-life certification",
    }, indent=2) + "\n")
    print(f"{summary['packageCount']} Debian packages; {summary['sourceVersionCount']} source versions;"
          f" {summary['assessedCveSourceVersions']} unique CVE/source-version assessments;"
          f" {len(affected)} affected matches; {summary['blockingCount']} blocking.")
    print("Review flags:", json.dumps(summary["redFlags"], sort_keys=True))
    print("Gate:", summary["releaseGate"], "(not a zero-vulnerability or security-support claim)")
    return bool(summary["blockingCount"])


if __name__ == "__main__":
    raise SystemExit(main())
