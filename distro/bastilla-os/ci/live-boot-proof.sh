#!/bin/sh
# Read-only evidence from the running live VM, not the build chroot.
# Output is the dedicated QEMU proof UART (systemd opens it before dropping UID).
set -eu
fail() { printf 'BASTILLA_BOOT_PROOF_FAILED stage=%s\n' "$1"; exit 1; }
printf 'BASTILLA_BOOT_PROOF_STAGE start\n'
grep -qw 'boot=live' /proc/cmdline || fail not-live
grep -Fxq 'BASTILLA_RELEASE="2810"' /etc/bastilla-os-release || fail wrong-release
test "$(cat /proc/1/comm)" = systemd || fail wrong-init
test "$(id -un)" = bastilla-autonomous || fail wrong-uid
test -c /dev/ttyS1 || fail missing-proof-uart
printf 'BASTILLA_BOOT_PROOF_STAGE identity-ok\n'
# Type=simple can be active before the server owns its socket; poll its real IPC.
# Run under the daemon's exact account, without runuser/PAM or interactive login.
i=0
last=daemon-not-active
while [ "$i" -lt 16 ]; do
  if timeout -k 1s 5s systemctl is-active --quiet bastilla-autonomous.service; then
    last=daemon-socket-unavailable
    if response=$(timeout -k 1s 5s /usr/bin/python3 /usr/libexec/bastilla-autonomous.py status 2>/dev/null); then
      last=daemon-status-invalid
      if printf '%s' "$response" | python3 -c 'import json,sys; r=json.load(sys.stdin); assert r["ok"] is True and r["result"]["scheduler_running"] is True and r["result"]["concurrency_limit"] == 2' 2>/dev/null; then
        # Prove the actual socket-activated native reasoning service too.
        if ! timeout -k 1s 5s /usr/bin/python3 - <<'PYARS'
import socket,json
with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
    s.settimeout(4)
    q='ARS28 verify '+json.dumps({'tasks':[{'id':'boot','kind':'linear','input':{'a':3,'b':5,'c':2}}]})
    s.connect('/run/ars28-os.sock')
    s.sendall((json.dumps({'question':q})+'\n').encode())
    data=b''
    while not data.endswith(b'\n'):
        chunk=s.recv(4096)
        if not chunk: break
        data+=chunk
        assert len(data)<65536
    r=json.loads(data)
    assert r['ok'] is True and r['answers']['boot']=='-1'
PYARS
        then fail ars28-socket-proof;fi
        systemctl is-active --quiet ars28-os.service || fail ars28-service-inactive
        printf 'ARS28_NATIVE_PROOF_V1 socket=ok answer=-1\n'
        mode=bios
        [ ! -d /sys/firmware/efi ] || mode=uefi
        printf 'BASTILLA_BOOT_PROOF_V1 mode=%s kernel=%s pid1=systemd daemon=ipc-ok boot_id=%s\n' \
          "$mode" "$(uname -r)" "$(cat /proc/sys/kernel/random/boot_id)"
        exit 0
      fi
    fi
  fi
  i=$((i + 1))
  if [ "$((i % 5))" -eq 1 ]; then printf 'BASTILLA_BOOT_PROOF_STAGE attempt=%s status=%s\n' "$i" "$last"; fi
  sleep 2
done
fail "$last"
