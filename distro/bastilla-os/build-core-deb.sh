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
artifact="$out/bastilla-os-core_2810.0.2~ars28_all.deb"
[[ ! -e $artifact && ! -L $artifact ]] || { echo "Refusing overwrite: $artifact" >&2; exit 4; }
stage=$(mktemp -d -- "$out/.bastilla-core.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
pkg="$stage/pkg"
if command -v esbuild >/dev/null; then bundler=$(command -v esbuild)
elif [[ -x "$repo/node_modules/@esbuild/linux-x64/bin/esbuild" ]]; then bundler="$repo/node_modules/@esbuild/linux-x64/bin/esbuild"
else echo 'Missing esbuild: install Debian esbuild or use the locked npm dependencies' >&2; exit 3; fi
mkdir -p "$pkg/DEBIAN" "$pkg/usr/libexec" "$pkg/usr/lib/systemd/system" "$pkg/usr/lib/sysusers.d" "$pkg/usr/share/doc/bastilla-os-core"
cp -a -- "$here/rootfs/." "$pkg/"
mkdir -p "$pkg/usr/libexec/ars28-os" "$pkg/usr/bin"
"$bundler" "$repo/ars28-os/daemon.ts" --bundle --platform=node --format=cjs --target=node20 --outfile="$pkg/usr/libexec/ars28-os/daemon.cjs"
install -m 0755 "$repo/ars28-os/ars28ctl" "$pkg/usr/bin/ars28ctl"
install -m 0644 "$repo/ars28-os/ars28-os.service" "$repo/ars28-os/ars28-os.socket" "$pkg/usr/lib/systemd/system/"
printf '%s\n' 'g ars28-client -' > "$pkg/usr/lib/sysusers.d/ars28-client.conf"
install -m 0755 "$daemon" "$pkg/usr/libexec/bastilla-autonomous.py"
sed 's@/usr/local/libexec/bastilla-autonomous.py@/usr/libexec/bastilla-autonomous.py@g' "$unit" > "$pkg/usr/lib/systemd/system/bastilla-autonomous.service"
chmod 0644 "$pkg/usr/lib/systemd/system/bastilla-autonomous.service"
grep -Fq '/usr/libexec/bastilla-autonomous.py' "$pkg/usr/lib/systemd/system/bastilla-autonomous.service" || { echo 'Daemon service does not address packaged executable.' >&2; exit 3; }
cat > "$pkg/usr/lib/sysusers.d/bastilla-autonomous.conf" <<'SYSUSER'
u bastilla-autonomous - "Bastilla OS local autonomous service" /var/lib/bastilla-autonomous /usr/sbin/nologin
SYSUSER
cat > "$pkg/DEBIAN/control" <<'CONTROL'
Package: bastilla-os-core
Version: 2810.0.2~ars28
Section: admin
Priority: optional
Architecture: all
Maintainer: Bastilla OS Project <u6930438163-code@users.noreply.github.com>
Depends: python3 (>= 3.11), nodejs (>= 20), systemd, init-system-helpers, ca-certificates
Description: Bastilla OS 2810 local daemon and Debian 13 derivative identity
 Experimental identity, local-only autonomous service, and protective defaults.
 The package does not configure paid inference APIs or embed access credentials.
CONTROL
cat > "$pkg/DEBIAN/conffiles" <<'CONF'
/etc/bastilla-os-release
/etc/apt/apt.conf.d/99bastilla-security
/etc/ssh/sshd_config.d/00-bastilla-security.conf
/etc/update-motd.d/10-bastilla
CONF
cat > "$pkg/DEBIAN/postinst" <<'POST'
#!/bin/sh
set -e
if [ "$1" = configure ]; then
    systemd-sysusers /usr/lib/sysusers.d/bastilla-autonomous.conf /usr/lib/sysusers.d/ars28-client.conf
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
    if deb-systemd-helper was-enabled ars28-os.socket; then
        deb-systemd-helper enable ars28-os.socket >/dev/null
    fi
    deb-systemd-helper update-state ars28-os.socket >/dev/null || true
    if [ -d /run/systemd/system ]; then systemctl daemon-reload || true; fi
fi
exit 0
POST
cat > "$pkg/DEBIAN/prerm" <<'PRERM'
#!/bin/sh
set -e
if [ "$1" = remove ]; then
    if [ -d /run/systemd/system ]; then deb-systemd-invoke stop bastilla-autonomous.service ars28-os.service ars28-os.socket >/dev/null || true; fi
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
if [ "$1" = purge ]; then deb-systemd-helper purge bastilla-autonomous.service ars28-os.socket >/dev/null || true; fi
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
