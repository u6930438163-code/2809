#!/bin/sh
# Read-only evidence from the running live VM, not the build chroot.
set -eu
grep -qw 'boot=live' /proc/cmdline
grep -Fxq 'BASTILLA_RELEASE="2810"' /etc/bastilla-os-release
test "$(cat /proc/1/comm)" = systemd
test -c /dev/ttyS0
# Type=simple can be active before the server owns its socket; poll its real IPC.
i=0
while [ "$i" -lt 45 ]; do
  if systemctl is-active --quiet bastilla-autonomous.service &&
    response=$(timeout 3 runuser -u bastilla-autonomous -- /usr/bin/python3 /usr/libexec/bastilla-autonomous.py status 2>/dev/null) &&
    printf '%s' "$response" | python3 -c 'import json,sys; r=json.load(sys.stdin); assert r["ok"] is True and r["scheduler_running"] is True and r["concurrency_limit"] == 2'
  then
    mode=bios
    [ ! -d /sys/firmware/efi ] || mode=uefi
    printf 'BASTILLA_BOOT_PROOF_V1 mode=%s kernel=%s pid1=systemd daemon=ipc-ok boot_id=%s\n' \
      "$mode" "$(uname -r)" "$(cat /proc/sys/kernel/random/boot_id)" > /dev/ttyS0
    exit 0
  fi
  i=$((i + 1))
  sleep 2
done
echo 'Live boot proof failed: local daemon IPC not ready' >&2
exit 1
