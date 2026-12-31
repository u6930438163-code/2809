#!/bin/sh
# Read-only observations from a real KDE live guest, not a visual screenshot.
set -eu
fail() { printf 'BASTILLA_DESKTOP_PROOF_FAILED stage=%s\n' "$1"; exit 1; }
grep -qw boot=live /proc/cmdline || fail not-live
test "$(cat /proc/1/comm)" = systemd || fail wrong-init
test "$(id -un)" = bastilla-autonomous || fail wrong-uid
test -c /dev/ttyS2 || fail missing-proof-uart
printf 'BASTILLA_DESKTOP_PROOF_STAGE identity-ok\n'
i=0
last=graphical-target-not-active
while [ "$i" -lt 20 ]; do
  if timeout -k 1s 3s systemctl is-active --quiet graphical.target; then
    last=display-manager-not-active
    if timeout -k 1s 3s systemctl is-active --quiet display-manager.service &&
       test "$(timeout -k 1s 3s systemctl show display-manager.service -p Id --value)" = sddm.service; then
      last=display-manager-process-not-observed
      pid=$(timeout -k 1s 3s systemctl show display-manager.service -p MainPID --value)
      case "$pid" in ''|*[!0-9]*|0) ;; *)
        if test "$(cat "/proc/$pid/comm" 2>/dev/null)" = sddm; then
          plasma=not-observed
          if pgrep -x plasmashell >/dev/null 2>&1; then plasma=observed; fi
          mode=bios
          [ ! -d /sys/firmware/efi ] || mode=uefi
          printf 'BASTILLA_DESKTOP_PROOF_V1 mode=%s graphical_target=active display_manager=sddm process=observed plasma_process=%s boot_id=%s\n' \
            "$mode" "$plasma" "$(cat /proc/sys/kernel/random/boot_id)"
          exit 0
        fi
      esac
    fi
  fi
  i=$((i + 1))
  if [ "$((i % 5))" -eq 1 ]; then printf 'BASTILLA_DESKTOP_PROOF_STAGE attempt=%s status=%s\n' "$i" "$last"; fi
  sleep 3
done
fail "$last"
