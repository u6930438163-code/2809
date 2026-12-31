#!/usr/bin/env bash
# Rootless offline tests for source checks, real core archive and NoCloud provisioning files.
set -Eeuo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
bash "$here/build.sh" check --output "$tmp/never-created" | grep -q '^CHECK_OK'
[[ ! -e "$tmp/never-created" ]]
if bash "$here/build.sh" check --profile bad >/dev/null 2>&1; then echo 'Invalid profile passed' >&2; exit 1; fi
if bash "$here/build.sh" check --base-sha512 bad >/dev/null 2>&1; then echo 'Invalid digest passed' >&2; exit 1; fi
bash "$here/build-core-deb.sh" --output "$tmp/deb" >/dev/null
deb="$tmp/deb/bastilla-os-core_2810.0.1~exp1_all.deb"
[[ $(dpkg-deb -f "$deb" Package) == bastilla-os-core ]]
dpkg-deb -x "$deb" "$tmp/extracted"
test -x "$tmp/extracted/usr/libexec/bastilla-autonomous.py"
grep -Fq '/usr/libexec/bastilla-autonomous.py' "$tmp/extracted/usr/lib/systemd/system/bastilla-autonomous.service"
grep -Fq 'PermitRootLogin no' "$tmp/extracted/etc/ssh/sshd_config.d/00-bastilla-security.conf"
grep -Fxq 'ID=debian' "$tmp/extracted/usr/share/bastilla-os/os-release"
test -x "$tmp/extracted/usr/libexec/bastilla-desktop-theme"
grep -Fxq 'OnlyShowIn=KDE;' "$tmp/extracted/etc/skel/.config/autostart/bastilla-meridian.desktop"
grep -Fxq 'ListenStream=' "$tmp/extracted/etc/systemd/system/cockpit.socket.d/10-bastilla-loopback.conf"
grep -Fxq 'ListenStream=127.0.0.1:9090' "$tmp/extracted/etc/systemd/system/cockpit.socket.d/10-bastilla-loopback.conf"
grep -Fxq 'ConditionKernelCommandLine=!boot=live' "$tmp/extracted/etc/systemd/system/cockpit.socket.d/10-bastilla-loopback.conf"
python3 - "$tmp/extracted" <<'PYTEST'
import configparser,json,sys,xml.etree.ElementTree as ET
from pathlib import Path
root=Path(sys.argv[1])
colors=configparser.ConfigParser();colors.read(root/"usr/share/color-schemes/BastillaMeridian.colors")
assert colors["General"]["Name"]=="Bastilla Meridian"
assert "Colors:Selection" in colors
conf=configparser.ConfigParser();conf.read(root/"etc/cockpit/cockpit.conf")
assert conf["WebService"]["AllowUnencrypted"]=="false"
assert conf["WebService"]["LoginTo"]=="false"
assert conf["WebService"]["AllowMultiHost"]=="false"
assert conf["Session"]["IdleTimeout"]=="15"
wall=root/"usr/share/wallpapers/org.bastilla.meridian"
assert json.loads((wall/"metadata.json").read_text())["KPlugin"]["Id"]=="org.bastilla.meridian"
assert ET.parse(wall/"contents/images/1920x1080.svg").getroot().tag.endswith("svg")
PYTEST
cmp "$here/profiles/desktop.list" "$here/profiles/kde.list"
grep -Fxq kde-plasma-desktop "$here/profiles/desktop.list"
grep -Fxq cockpit-ws "$here/profiles/desktop.list"
! grep -Eq '^(lightdm|gdm3|xfce4)$' "$here/profiles/desktop.list"
grep -Fxq xfce4 "$here/profiles/xfce.list"
sh -n "$tmp/extracted/usr/libexec/bastilla-desktop-theme"
if bash "$here/build-core-deb.sh" --output "$tmp/deb" >/dev/null 2>&1; then echo 'Overwrite not denied' >&2; exit 1; fi
ssh-keygen -q -t ed25519 -N '' -f "$tmp/test-only" </dev/null
bash "$here/make-cloud-init.sh" --ssh-key "$tmp/test-only.pub" --output "$tmp/seed" --files-only >/dev/null
grep -Fq 'ssh_pwauth: false' "$tmp/seed/user-data"
grep -Fq 'disable_root: true' "$tmp/seed/user-data"
grep -Fq 'ssh-ed25519' "$tmp/seed/user-data"
grep -Fq 'instance-id: bastilla-2810-' "$tmp/seed/meta-data"
if bash "$here/make-cloud-init.sh" --ssh-key "$tmp/test-only" --output "$tmp/unsafe" --files-only >/dev/null 2>&1; then echo 'Private key accepted' >&2; exit 1; fi
printf '%s\n' 'Rootless tests passed (actual core DEB inspected, seed files checked, no ISO/disk or boot run).'
