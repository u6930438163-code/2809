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
        # TCG boot can briefly delay socket activation. Retry transient I/O only;
        # never accept invalid math, invalid JSON, or permission failures.
        rc=0
        timeout -k 1s 65s /usr/bin/python3 - <<'PYARS' || rc=$?
import socket,json,time,errno,sys
q='ARS28 verify '+json.dumps({'tasks':[{'id':'boot','kind':'linear','input':{'a':3,'b':5,'c':2}}]})
request=(json.dumps({'question':q})+'\n').encode()
retry={errno.ENOENT,errno.ECONNREFUSED,errno.ECONNRESET,errno.EPIPE,errno.EAGAIN,errno.EINTR,errno.ETIMEDOUT}
for n in range(5):
    try:
        with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
            s.settimeout(10)
            s.connect('/run/ars28-os.sock')
            s.sendall(request)
            data=b''
            while not data.endswith(b'\n'):
                chunk=s.recv(4096)
                if not chunk: break
                data+=chunk
                if len(data)>=65536: sys.exit(22)
            if not data:
                raise ConnectionResetError(errno.ECONNRESET,'no response')
            if not data.endswith(b'\n'): sys.exit(22)
        try:
            r=json.loads(data)
            if r.get('ok') is not True or r.get('answers',{}).get('boot')!='-1':
                sys.exit(22)
        except (ValueError,TypeError,AttributeError): sys.exit(22)
        sys.exit(0)
    except OSError as exc:
        if not isinstance(exc, TimeoutError) and exc.errno not in retry:
            sys.exit(23)
        if n<4: time.sleep(2)
sys.exit(24)
PYARS
        case "$rc" in
          0) ;;
          22) fail ars28-invalid-proof ;;
          23) fail ars28-permission-or-protocol ;;
          24|124|137) fail ars28-transient-io-exhausted ;;
          *) fail ars28-probe-unexpected ;;
        esac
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
