"""Verify actual installed package inventory for native KDE images."""
import argparse
import csv
import json
from pathlib import Path
import subprocess

REQUIRED = {"bastilla-os-core", "kde-plasma-desktop", "plasma-desktop", "plasma-workspace",
            "sddm", "konsole", "dolphin", "kate", "cockpit-ws", "cockpit-system"}


def validate(path):
    with path.open(newline="") as stream:
        versions = {row["binary_package"].split(":")[0]: row["version"]
                    for row in csv.DictReader(stream, delimiter="\t")}
    absent = REQUIRED - versions.keys()
    if absent:
        raise ValueError("Required desktop packages missing: " + ", ".join(sorted(absent)))
    for package in ("plasma-desktop", "plasma-workspace"):
        version = versions[package].split(":")[-1]
        if subprocess.run(["dpkg", "--compare-versions", version, "ge", "6"], check=False).returncode:
            raise ValueError(f"{package} is not Plasma 6 or newer")
        if subprocess.run(["dpkg", "--compare-versions", version, "lt", "7"], check=False).returncode:
            raise ValueError(f"{package} is not Plasma 6")
    return {"verified": True, "packages": {key: versions[key] for key in sorted(REQUIRED)}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    result = json.dumps(validate(args.inventory), indent=2) + "\n"
    with args.output.open("x") as stream:
        stream.write(result)
    print(result, end="")
