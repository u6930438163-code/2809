#!/usr/bin/env bash
# Inspect actual ISO package database and both firmware boot catalog entries.
set -Eeuo pipefail
iso=$(realpath -- "$1")
out=$(realpath -- "$2")
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
xorriso -indev "$iso" -report_el_torito plain > "$out/iso-boot-catalog.txt" 2>&1
grep -Eiq 'El Torito boot img.*BIOS' "$out/iso-boot-catalog.txt"
grep -Eiq 'El Torito boot img.*UEFI' "$out/iso-boot-catalog.txt"
xorriso -osirrox on -indev "$iso" -extract /live/filesystem.squashfs "$work/root.squashfs" >/dev/null 2>&1
unsquashfs -no-progress -d "$work/root" "$work/root.squashfs" var/lib/dpkg/status usr/share/bastillaos/build-evidence/apt-upgrade.txt >/dev/null
test -s "$work/root/usr/share/bastillaos/build-evidence/apt-upgrade.txt"
cp "$work/root/usr/share/bastillaos/build-evidence/apt-upgrade.txt" "$out/apt-upgrade.txt"
python3 "$(dirname -- "$0")/verify-apt-proof.py" "$out/apt-upgrade.txt" | tee "$out/apt-upgrade.json"
test -s "$work/root/var/lib/dpkg/status"
{
  printf 'binary_package\tversion\tsource_package\tsource_version\n'
  dpkg-query --admindir="$work/root/var/lib/dpkg" -W -f='${db:Status-Abbrev}\t${binary:Package}\t${Version}\t${source:Package}\t${source:Version}\n' |
    awk -F '\t' 'BEGIN{OFS="\t"} $1 ~ /^ii/{if(!$2||!$3||!$4||!$5) exit 2; print $2,$3,$4,$5}' | sort
} > "$out/original-packages.tsv"
for package in bastillaos-system kde-full plasma-desktop plasma-workspace sddm konsole dolphin firefox-esr; do
  grep -Eq "^$package(:[[:alnum:]-]+)?[[:blank:]]" "$out/original-packages.tsv" || { echo "Missing required original desktop package: $package" >&2; exit 1; }
done
n=$(wc -l < "$out/original-packages.tsv")
[[ $n -gt 100 ]] || { echo "Unexpectedly small full KDE package inventory" >&2; exit 1; }
awk -F '\t' '$1 ~ /^(bastillaos-system|kde-full|plasma-desktop|plasma-workspace|sddm)(:.*)?$/ {print $1, $2}' "$out/original-packages.tsv"
echo "$((n - 1)) actual installed packages"
