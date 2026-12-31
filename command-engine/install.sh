#!/bin/sh
# Manual installation only. Does not enable or start the privileged broker.
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
umask 077
[ "$#" -eq 1 ] && [ "$1" = '--install' ] || { echo 'Usage: sudo sh command-engine/install.sh --install (after owner code review)' >&2; exit 2; }
[ "$(id -u)" = '0' ] || { echo 'Run as the Linux owner/root; do not grant the agent sudo.' >&2; exit 1; }
[ -x /usr/bin/python3 ] && [ -x /usr/bin/systemctl ] || { echo 'Python 3 and systemd required' >&2; exit 1; }
getent passwd bastilla-agent >/dev/null && getent group bastilla-agent >/dev/null || { echo 'Create dedicated unprivileged bastilla-agent account and group first.' >&2; exit 1; }
# Use standard system locations only; never consume paths or commands from chat.
SOURCE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
secure_dir() {
  path=$1; mode=$2
  if [ -e "$path" ] || [ -L "$path" ]; then
    [ -d "$path" ] && [ ! -L "$path" ] && [ "$(stat -c '%u' "$path")" = '0' ] || { echo "Unsafe existing directory: $path" >&2; exit 1; }
    # Strictly refuse pre-existing group/world write; private log/state dirs are
    # additionally checked by the engine before any privileged operation.
    python3 -I -c 'import os,sys; s=os.stat(sys.argv[1]); sys.exit(0 if s.st_mode & 0o022 == 0 else 1)' "$path" || { echo "Insecure permissions: $path" >&2; exit 1; }
  else
    install -d -o root -g root -m "$mode" "$path"
  fi
}
secure_file_destination() {
  path=$1
  if [ -e "$path" ] || [ -L "$path" ]; then
    [ -f "$path" ] && [ ! -L "$path" ] && [ "$(stat -c '%u' "$path")" = '0' ] || { echo "Unsafe existing file: $path" >&2; exit 1; }
  fi
}
secure_dir /usr/lib/bastilla-command 0755
secure_dir /etc/bastilla 0755
secure_dir /var/lib/bastilla-command 0700
secure_dir /var/lib/bastilla-command/approvals 0700
secure_dir /var/log/bastilla-command 0700
for path in /usr/lib/bastilla-command/engine.py /usr/local/bin/bastillactl \
  /etc/systemd/system/bastilla-command.service /etc/systemd/system/bastilla-command.socket \
  /etc/bastilla/command-policy.json; do secure_file_destination "$path"; done
install -o root -g root -m 0644 "$SOURCE/engine.py" /usr/lib/bastilla-command/engine.py
install -o root -g root -m 0755 "$SOURCE/bastillactl" /usr/local/bin/bastillactl
install -o root -g root -m 0644 "$SOURCE/bastilla-command.service" /etc/systemd/system/bastilla-command.service
install -o root -g root -m 0644 "$SOURCE/bastilla-command.socket" /etc/systemd/system/bastilla-command.socket
if [ ! -e /etc/bastilla/command-policy.json ]; then
  install -o root -g root -m 0600 "$SOURCE/policy.example.json" /etc/bastilla/command-policy.json
fi
printf '%s\n' 'Installed files only. Existing policy preserved; no daemon enabled or started.' \
  'Review /etc/bastilla/command-policy.json as root, then explicitly enable the socket:' \
  '  systemctl daemon-reload && systemctl enable --now bastilla-command.socket'
