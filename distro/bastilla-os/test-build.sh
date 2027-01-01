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
deb="$tmp/deb/bastilla-os-core_2810.0.2~ars28_all.deb"
[[ $(dpkg-deb -f "$deb" Package) == bastilla-os-core ]]
dpkg-deb -x "$deb" "$tmp/extracted"
test -x "$tmp/extracted/usr/libexec/bastilla-autonomous.py"
test -x "$tmp/extracted/usr/bin/ars28ctl"
test -s "$tmp/extracted/usr/libexec/ars28-os/daemon.cjs"
test -s "$tmp/extracted/usr/lib/systemd/system/ars28-os.service"
printf '%s\n' '{"question":"ARS28 verify {\"tasks\":[{\"id\":\"a\",\"kind\":\"linear\",\"input\":{\"a\":3,\"b\":5,\"c\":2}}]}"}' | node "$tmp/extracted/usr/libexec/ars28-os/daemon.cjs" --stdio | grep -q '"a":"-1"'

grep -Fq '/usr/libexec/bastilla-autonomous.py' "$tmp/extracted/usr/lib/systemd/system/bastilla-autonomous.service"
grep -Fq 'PermitRootLogin no' "$tmp/extracted/etc/ssh/sshd_config.d/00-bastilla-security.conf"
grep -Fxq 'ID=debian' "$tmp/extracted/usr/share/bastilla-os/os-release"
if bash "$here/build-core-deb.sh" --output "$tmp/deb" >/dev/null 2>&1; then echo 'Overwrite not denied' >&2; exit 1; fi
ssh-keygen -q -t ed25519 -N '' -f "$tmp/test-only" </dev/null
bash "$here/make-cloud-init.sh" --ssh-key "$tmp/test-only.pub" --output "$tmp/seed" --files-only >/dev/null
grep -Fq 'ssh_pwauth: false' "$tmp/seed/user-data"
grep -Fq 'disable_root: true' "$tmp/seed/user-data"
grep -Fq 'ssh-ed25519' "$tmp/seed/user-data"
grep -Fq 'instance-id: bastilla-2810-' "$tmp/seed/meta-data"
if bash "$here/make-cloud-init.sh" --ssh-key "$tmp/test-only" --output "$tmp/unsafe" --files-only >/dev/null 2>&1; then echo 'Private key accepted' >&2; exit 1; fi
printf '%s\n' 'Rootless tests passed (actual core DEB inspected, seed files checked, no ISO/disk or boot run).'
