#!/usr/bin/env bash
# Build the actual architecture-independent Bastilla derivative package, no install.
set -Eeuo pipefail
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
repo=$(cd -- "$here/../.." && pwd -P)
out=$PWD
if [[ $# -eq 2 && $1 == --output ]]; then out=$2; elif [[ $# -ne 0 ]]; then
  printf '%s\n' 'Usage: build-core-deb.sh [--output DIRECTORY]' >&2; exit 2
fi
daemon="$repo/deploy/daemon/bastilla-autonomous.py"
unit="$repo/deploy/systemd/bastilla-autonomous.service"
[[ -s $daemon && -s $unit ]] || { echo 'Missing actual Bastilla daemon and systemd service source; refusing empty package.' >&2; exit 3; }
command -v dpkg-deb >/dev/null || { echo 'Install Debian dpkg-dev/dpkg.' >&2; exit 3; }
mkdir -p -- "$out"
out=$(cd -- "$out" && pwd -P)
artifact="$out/bastilla-os-core_2810.0.1~exp1_all.deb"
[[ ! -e $artifact && ! -L $artifact ]] || { echo "Refusing overwrite: $artifact" >&2; exit 4; }
stage=$(mktemp -d -- "$out/.bastilla-core.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
pkg="$stage/pkg"
mkdir -p "$pkg/DEBIAN" "$pkg/usr/libexec" "$pkg/usr/lib/systemd/system" "$pkg/usr/lib/sysusers.d" "$pkg/usr/share/doc/bastilla-os-core"
cp -a -- "$here/rootfs/." "$pkg/"
install -m 0755 "$daemon" "$pkg/usr/libexec/bastilla-autonomous.py"
sed 's@/usr/local/libexec/bastilla-autonomous.py@/usr/libexec/bastilla-autonomous.py@g' "$unit" > "$pkg/usr/lib/systemd/system/bastilla-autonomous.service"
chmod 0644 "$pkg/usr/lib/systemd/system/bastilla-autonomous.service"
grep -Fq '/usr/libexec/bastilla-autonomous.py' "$pkg/usr/lib/systemd/system/bastilla-autonomous.service" || { echo 'Daemon service does not address packaged executable.' >&2; exit 3; }
cat > "$pkg/usr/lib/sysusers.d/bastilla-autonomous.conf" <<'SYSUSER'
u bastilla-autonomous - "Bastilla OS local autonomous service" /var/lib/bastilla-autonomous /usr/sbin/nologin
SYSUSER
cat > "$pkg/DEBIAN/control" <<'CONTROL'
Package: bastilla-os-core
Version: 2810.0.1~exp1
Section: admin
Priority: optional
Architecture: all
Maintainer: Bastilla OS Project <u6930438163-code@users.noreply.github.com>
Depends: python3 (>= 3.11), systemd, init-system-helpers, ca-certificates
Description: Bastilla OS 2810 local daemon and Debian 13 derivative identity
 Experimental identity, local-only autonomous service, and protective defaults.
 The package does not configure paid inference APIs or embed access credentials.
CONTROL
cat > "$pkg/DEBIAN/conffiles" <<'CONF'
/etc/bastilla-os-release
/etc/apt/apt.conf.d/99bastilla-security
/etc/ssh/sshd_config.d/00-bastilla-security.conf
/etc/update-motd.d/10-bastilla
/etc/skel/.config/autostart/bastilla-meridian.desktop
/etc/systemd/system/cockpit.socket.d/10-bastilla-loopback.conf
/etc/cockpit/cockpit.conf
CONF
cat > "$pkg/DEBIAN/postinst" <<'POST'
#!/bin/sh
set -e
if [ "$1" = configure ]; then
    systemd-sysusers /usr/lib/sysusers.d/bastilla-autonomous.conf
    # Keep upstream ID=debian and VERSION_ID=13 for tooling compatibility.
    # An administrator's existing regular /etc/os-release is never overwritten.
    if [ ! -e /etc/os-release ] || [ -L /etc/os-release ]; then
        rm -f /etc/os-release
        install -m 0644 /usr/share/bastilla-os/os-release /etc/os-release
    fi
    # Enable for the next boot. Never launch unattended as a side effect of installation.
    if deb-systemd-helper was-enabled bastilla-autonomous.service; then
        deb-systemd-helper enable bastilla-autonomous.service >/dev/null
    fi
    deb-systemd-helper update-state bastilla-autonomous.service >/dev/null || true
    if [ -d /run/systemd/system ]; then systemctl daemon-reload || true; fi
fi
exit 0
POST
cat > "$pkg/DEBIAN/prerm" <<'PRERM'
#!/bin/sh
set -e
if [ "$1" = remove ]; then
    if [ -d /run/systemd/system ]; then deb-systemd-invoke stop bastilla-autonomous.service >/dev/null || true; fi
    # Restore a generated identity only if it is byte-identical; preserve user edits.
    if [ -f /etc/os-release ] && [ ! -L /etc/os-release ] &&
        cmp -s /etc/os-release /usr/share/bastilla-os/os-release &&
        [ -f /usr/lib/os-release ]; then
        rm -f /etc/os-release
        ln -s ../usr/lib/os-release /etc/os-release
    fi
fi
exit 0
PRERM
cat > "$pkg/DEBIAN/postrm" <<'POSTRM'
#!/bin/sh
set -e
if [ "$1" = purge ]; then deb-systemd-helper purge bastilla-autonomous.service >/dev/null || true; fi
if [ "$1" = remove ] || [ "$1" = purge ]; then
    if [ -d /run/systemd/system ]; then systemctl daemon-reload || true; fi
fi
# Deliberately never remove the service user's state or operator data.
exit 0
POSTRM
chmod 0755 "$pkg/DEBIAN/"{postinst,prerm,postrm}
printf '%s\n' 'Bastilla OS project files. See source repository notices and third-party Debian package licenses.' > "$pkg/usr/share/doc/bastilla-os-core/copyright"
# DEB has root-owned archive entries without requiring a root builder.
dpkg-deb --root-owner-group --build "$pkg" "$stage/core.deb" >/dev/null
# ln is atomic and refuses an existing output even if another build races us.
ln -- "$stage/core.deb" "$artifact"
printf '%s\n' "$artifact"
