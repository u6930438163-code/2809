#!/usr/bin/env bash
# Build experimental Bastilla OS 2810 images. Never write a real disk or install to host.
set -Eeuo pipefail
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
repo=$(cd -- "$here/../.." && pwd -P)
usage() {
  cat <<'HELP'
Usage: build.sh check|iso|qcow2|raw|all [--profile PROFILE]
                [--output DIRECTORY] [--confirm-disposable-host]
                [--base-sha512 REVIEWED_128_HEX_DIGEST]
The default profile is desktop; check is rootless, with no network or modification.
ISO/all require root on a disposable Debian 13 amd64 build host.
QCOW2/RAW use a digest-pinned official Debian 13 amd64 cloud image.
Build outputs are experimental, local files only; never overwritten.
HELP
}
die() { echo "ERROR: $*" >&2; exit 1; }
need() { local c; for c in "$@"; do command -v "$c" >/dev/null || die "Missing prerequisite: $c (see README.md)"; done; }
mode=${1:-}; [[ $# -eq 0 ]] || shift
[[ $mode != --help && $mode != -h ]] || { usage; exit 0; }
[[ $mode =~ ^(check|iso|qcow2|raw|all)$ ]] || { usage >&2; exit 2; }
profile=desktop
output="$PWD/bastilla-build-output"
disposable=0
# Digest verified from the official Debian SHA512SUMS over HTTPS on 2026-12-31.
# It is deliberately pinned rather than auto-trusting a changed latest image.
base_sha=95353a3ba8480eb3560ccbb6cff82738d9d0fb066cc30fff9ce8d6978468f8cb82d5b935b8f150d3f481f33dba62be6b2236e7a79111e33569762269867a2e42
while [[ $# -gt 0 ]]; do
  case $1 in
    --profile) [[ $# -ge 2 ]] || die 'Missing profile'; profile=$2; shift 2 ;;
    --output) [[ $# -ge 2 ]] || die 'Missing output directory'; output=$2; shift 2 ;;
    --base-sha512) [[ $# -ge 2 ]] || die 'Missing base digest'; base_sha=${2,,}; shift 2 ;;
    --confirm-disposable-host) disposable=1; shift ;;
    *) die "Unrecognized option: $1" ;;
  esac
done
profiles=(core desktop server kde xfce gnome ai-workstation scientific software-development cloud-infrastructure virtualization cybersecurity multimedia network-administration full-infrastructure)
[[ " ${profiles[*]} " == *" $profile "* ]] || die 'Unknown profile'
[[ $base_sha =~ ^[0-9a-f]{128}$ ]] || die 'Base SHA-512 must be exactly 128 hexadecimal digits'
need bash awk sort grep
validate_lists() {
  local file
  for file in common cloud "${profiles[@]}"; do
    [[ -s "$here/profiles/$file.list" ]] || die "Missing profile: $file"
    awk '/^[[:space:]]*#/ || /^[[:space:]]*$/ {next} !/^[a-z0-9][a-z0-9+.-]*$/ {exit 1}' "$here/profiles/$file.list" || die "Invalid package name in $file"
  done
  bash -n "$here/build-core-deb.sh"
  bash -n "$here/make-cloud-init.sh"
  bash -n "$here/cloud-customize.sh"
}
validate_lists
if [[ $mode == check ]]; then
  [[ -s "$here/rootfs/etc/bastilla-os-release" ]] || die 'Missing image identity'
  [[ -s "$repo/deploy/daemon/bastilla-autonomous.py" && -s "$repo/deploy/systemd/bastilla-autonomous.service" ]] || die 'Missing actual daemon/service source'
  printf '%s\n' 'CHECK_OK (profile syntax and required sources present; no image built, no boot verified).'
  exit 0
fi
need dpkg-deb dpkg-query sha256sum sha512sum mktemp realpath ln install python3
[[ $(uname -m) == x86_64 ]] || die 'Only x86_64 hosts are supported'
if [[ $mode == iso || $mode == all ]]; then
  [[ $EUID -eq 0 && $disposable -eq 1 ]] || die 'ISO requires root and --confirm-disposable-host on a disposable Debian 13 build VM/container'
  grep -Eq '^ID="?debian"?$' /etc/os-release && grep -Eq '^VERSION_ID="?13"?$' /etc/os-release ||
    die 'ISO build host must itself be Debian 13 (trixie)'
  need lb debootstrap xorriso unsquashfs findmnt
fi
if [[ $mode == qcow2 || $mode == raw || $mode == all ]]; then
  need curl qemu-img guestfish virt-resize virt-customize python3
fi
mkdir -p -- "$output"
output=$(cd -- "$output" && pwd -P)
[[ $output != / && -d $output && ! -L $output ]] || die 'Unsafe output directory'
stage=$(mktemp -d -- "$output/.bastilla-build.XXXXXXXX")
cleanup() {
  local rc=$?
  trap - EXIT
  if [[ -d "$stage/live-build/config" ]] && command -v lb >/dev/null; then
    (cd -- "$stage/live-build" && lb clean --purge >/dev/null 2>&1) || true
  fi
  # Only remove the directory we created, never traverse lingering mount points.
  if ! python3 - "$stage" <<'PYMOUNT'
import os,re,sys
prefix=os.path.realpath(sys.argv[1]) + os.sep
try:
    with open('/proc/self/mountinfo', encoding='utf-8') as f:
        for line in f:
            target=line.split()[4]
            target=re.sub(r'\\([0-7]{3})', lambda m: chr(int(m.group(1),8)), target)
            if target == prefix.rstrip(os.sep) or target.startswith(prefix):
                raise SystemExit(1)
except (OSError,IndexError):
    raise SystemExit(1)
PYMOUNT
  then
    printf 'Temporary live-build mounts remain; retained %s for operator cleanup.\n' "$stage" >&2
    [[ $rc -ne 0 ]] || rc=1
  else
    rm -rf -- "$stage"
  fi
  exit "$rc"
}
trap cleanup EXIT
package_list() {
  local files=("$here/profiles/common.list" "$here/profiles/$profile.list")
  if [[ $profile == full-infrastructure ]]; then
    for component in desktop server ai-workstation scientific software-development cloud-infrastructure virtualization cybersecurity multimedia network-administration; do files+=("$here/profiles/$component.list"); done
  fi
  [[ ${1:-} != cloud ]] || files+=("$here/profiles/cloud.list")
  awk '/^[a-z0-9][a-z0-9+.-]*$/' "${files[@]}" | sort -u
}
# dpkg state database is extracted from the produced artifact, not package wishes.
inventory() {
  local admindir=$1 dest=$2
  [[ -s "$admindir/status" ]] || die 'Missing actual package-status database in produced artifact'
  {
    printf 'binary_package\tversion\tsource_package\tsource_version\n'
    dpkg-query --admindir="$admindir" -W -f='${db:Status-Abbrev}\t${binary:Package}\t${Version}\t${source:Package}\t${source:Version}\n' |
      awk -F '\t' 'BEGIN{OFS="\t"} $1 ~ /^ii/{if(!$2||!$3||!$4||!$5) exit 2; print $2,$3,$4,$5}' | sort
  } > "$dest"
  grep -Eq '^bastilla-os-core(:[[:alnum:]-]+)?[[:blank:]]' "$dest" || die 'Actual artifact does not contain bastilla-os-core'
  [[ $(wc -l < "$dest") -gt 20 ]] || die 'Invalidly small package inventory'
}
revision() {
  if command -v git >/dev/null && git -C "$repo" rev-parse --verify HEAD >/dev/null 2>&1; then
    git -C "$repo" rev-parse HEAD
  else printf '%s\n' 'source archive (git unavailable)'; fi
}
publish() {
  local file=$1 name=$2 inv=$3 extra=$4 side
  [[ -s "$file" && -s "$inv" ]] || die 'Build output missing'
  for side in "$name" "$name.sha256" "$name.packages.tsv" "$name.build-info.txt"; do
    [[ ! -e "$output/$side" && ! -L "$output/$side" ]] || die "Refusing overwrite: $output/$side"
  done
  (
    cd -- "$stage"
    printf '%s  %s\n' "$(sha256sum "$file" | awk '{print $1}')" "$name" > "$name.sha256"
    {
      printf 'status=EXPERIMENTAL_BUILD_ONLY\nboot_verified=false\nformat=%s\nprofile=%s\n' "$name" "$profile"
      printf 'debian_base=13-trixie\narchitecture=amd64\nsource_revision=%s\n' "$(revision)"
      printf 'build_utc=%s\n' "$(date -u +%FT%TZ)"
      printf '%s\n' "$extra"
    } > "$name.build-info.txt"
  )
  # Hard links from private staging on same filesystem; no overwriting output.
  ln -- "$inv" "$output/$name.packages.tsv"
  ln -- "$stage/$name.sha256" "$output/$name.sha256"
  ln -- "$stage/$name.build-info.txt" "$output/$name.build-info.txt"
  ln -- "$file" "$output/$name"
  printf '%s\n' "BUILT (not boot-tested): $output/$name"
}
core_deb=$("$here/build-core-deb.sh" --output "$stage")
build_iso() {
  local build="$stage/live-build" iso inv name=bastilla-os-2810-amd64.iso
  mkdir -p "$build"
  (
    cd -- "$build"
    # Debian trixie live-build documented flags. Interactive installer only; no disk preseed.
    lb config --ignore-system-defaults --mode debian --distribution trixie --architecture amd64 \
      --binary-image iso-hybrid --bootloaders 'syslinux grub-efi' --debian-installer live \
      --debian-installer-distribution trixie --debian-installer-gui true \
      --archive-areas 'main non-free-firmware' --security true --updates true --backports false \
      --apt-secure true --apt-recommends true --apt-source-archives true \
      --mirror-bootstrap https://deb.debian.org/debian --mirror-chroot https://deb.debian.org/debian \
      --mirror-binary https://deb.debian.org/debian --mirror-chroot-security https://security.debian.org/debian-security \
      --mirror-binary-security https://security.debian.org/debian-security --mirror-debian-installer https://deb.debian.org/debian \
      --firmware-chroot true --firmware-binary true --uefi-secure-boot auto \
      --checksums sha256 --build-with-chroot true --initsystem systemd \
      --bootappend-live 'boot=live components username=bastilla hostname=bastilla-2810 console=tty0 console=ttyS0,115200n8' \
      --iso-application 'Bastilla OS 2810 (Debian 13)' --iso-publisher 'Bastilla OS' --iso-volume 'BASTILLA2810_AMD64'
    mkdir -p config/package-lists config/packages.chroot config/hooks/live config/includes.chroot/var/lib
    package_list > config/package-lists/bastilla.list.chroot
    cp -- "$core_deb" config/packages.chroot/
    printf "%s\n" live-build-stage-2810 > config/includes.chroot/var/lib/bastilla-image-build-marker
    # SSH on live/installed ISO is disabled by default; operator enables after provisioning.
    cp -- "$here/live-hardening.hook.chroot" config/hooks/live/0999-bastilla.hook.chroot
    chmod 0755 config/hooks/live/0999-bastilla.hook.chroot
    install -D -m 0755 "$here/ci/live-boot-proof.sh" config/includes.chroot/usr/libexec/bastilla-live-boot-proof
    install -D -m 0644 "$here/ci/validate_boot_status.py" config/includes.chroot/usr/libexec/bastilla-validate-boot-status.py
    install -D -m 0644 "$here/ci/live-boot-proof.service" config/includes.chroot/etc/systemd/system/bastilla-live-boot-proof.service
    mkdir -p config/includes.chroot/etc/systemd/system/multi-user.target.wants
    ln -s ../bastilla-live-boot-proof.service config/includes.chroot/etc/systemd/system/multi-user.target.wants/bastilla-live-boot-proof.service
    case "$profile" in desktop|kde|full-infrastructure)
      install -D -m 0755 "$here/ci/live-desktop-proof.sh" config/includes.chroot/usr/libexec/bastilla-live-desktop-proof
      install -D -m 0644 "$here/ci/live-desktop-proof.service" config/includes.chroot/etc/systemd/system/bastilla-live-desktop-proof.service
      mkdir -p config/includes.chroot/etc/systemd/system/graphical.target.wants
      ln -s ../bastilla-live-desktop-proof.service config/includes.chroot/etc/systemd/system/graphical.target.wants/bastilla-live-desktop-proof.service
    ;; esac
    lb build
  )
  mapfile -d '' -t isos < <(find "$build" -maxdepth 1 -type f -name '*.iso' -print0)
  [[ ${#isos[@]} -eq 1 ]] || die 'Expected exactly one live-build ISO; no ISO reported as successful'
  iso=${isos[0]}
  # Inspect boot catalog for both BIOS and EFI entries before reporting build success.
  xorriso -indev "$iso" -report_el_torito plain > "$stage/iso-boot-report.txt" 2>&1
  grep -Eiq 'El Torito boot img.*BIOS' "$stage/iso-boot-report.txt" || die 'ISO lacks BIOS El Torito entry'
  grep -Eiq 'El Torito boot img.*UEFI' "$stage/iso-boot-report.txt" || die 'ISO lacks UEFI El Torito entry'
  # Inspect installer paths and actual root filesystem package database.
  xorriso -indev "$iso" -ls /install > "$stage/iso-installer-report.txt" 2>&1 ||
    xorriso -indev "$iso" -ls /install.amd > "$stage/iso-installer-report.txt" 2>&1 || die 'Installer directory not found'
  grep -Eiq 'initrd|vmlinuz' "$stage/iso-installer-report.txt" || die 'Installer kernel/initrd not found'
  xorriso -osirrox on -indev "$iso" -extract /live/filesystem.squashfs "$stage/filesystem.squashfs" >/dev/null 2>&1
  unsquashfs -no-progress -d "$stage/iso-inventory" "$stage/filesystem.squashfs" var/lib/dpkg/status >/dev/null
  inv="$stage/iso-packages.tsv"
  inventory "$stage/iso-inventory/var/lib/dpkg" "$inv"
  publish "$iso" "$name" "$inv" $'boot_catalog_bios=true\nboot_catalog_uefi=true\ninstaller_files_present=true\nsecure_boot_verified=false'
}
build_cloud() {
  local base="$stage/debian-base.qcow2" disk="$stage/bastilla-cloud.qcow2" inv="$stage/cloud-packages.tsv" name base_url root size
  base_url='https://cdimage.debian.org/images/cloud/trixie/latest/debian-13-genericcloud-amd64.qcow2'
  curl --proto '=https' --proto-redir '=https' --max-redirs 3 -fSL --max-time 900 --retry 2 -o "$base" "$base_url"
  printf '%s  %s\n' "$base_sha" "$base" | sha512sum -c - || die 'Pinned upstream digest mismatch; review official SHA512SUMS before updating --base-sha512'
  qemu-img info -f qcow2 --output=json "$base" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["format"]=="qcow2" and not d.get("backing-filename") and not d.get("full-backing-filename")'
  qemu-img check -f qcow2 "$base" >/dev/null
  root=$(guestfish --ro --format=qcow2 -a "$base" -i inspect-get-roots)
  [[ $root =~ ^/dev/sd[a-z][0-9]+$ ]] || die 'Unsupported cloud root layout; no disk modified'
  size=12G; case $profile in desktop|kde|xfce|gnome) size=24G ;; full-infrastructure) size=48G ;; esac
  qemu-img create -f qcow2 "$disk" "$size" >/dev/null
  # Both operands are regular files in our private staging directory.
  virt-resize --format qcow2 --output-format qcow2 --unknown-filesystems error --expand "$root" "$base" "$disk"
  package_list cloud > "$stage/cloud-packages.list"
  export LIBGUESTFS_BACKEND=direct
  virt-customize --format qcow2 -a "$disk" --network --memsize 2048 --smp 2 \
    --upload "$core_deb:/tmp/bastilla-os-core.deb" --upload "$stage/cloud-packages.list:/tmp/bastilla-packages.list" \
    --run "$here/cloud-customize.sh" --root-password locked
  qemu-img check -f qcow2 "$disk" >/dev/null
  mkdir -p "$stage/cloud-inventory/var/lib/dpkg"
  guestfish --ro --format=qcow2 -a "$disk" -i download /var/lib/dpkg/status "$stage/cloud-inventory/var/lib/dpkg/status"
  inventory "$stage/cloud-inventory/var/lib/dpkg" "$inv"
  local info="upstream_url=$base_url"$'\n'"upstream_sha512=$base_sha"$'\n'"upstream_verification=operator-pinned_sha512 (not OpenPGP signed)"
  if [[ $mode == qcow2 || $mode == all ]]; then
    publish "$disk" bastilla-os-2810-amd64.qcow2 "$inv" "$info"
  fi
  if [[ $mode == raw || $mode == all ]]; then
    qemu-img convert -f qcow2 -O raw -S 4096 "$disk" "$stage/bastilla-cloud.raw"
    qemu-img compare -f qcow2 -F raw "$disk" "$stage/bastilla-cloud.raw"
    publish "$stage/bastilla-cloud.raw" bastilla-os-2810-amd64.raw "$inv" "$info"
  fi
}
case $mode in iso) build_iso ;; qcow2|raw) build_cloud ;; all) build_iso; build_cloud ;; esac
