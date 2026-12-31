#!/usr/bin/env bash
# Read-only target preflight. It neither creates a VM nor changes the host.
set -euo pipefail

data_parent=""
min_free=2048
usage() { printf '%s\n' "Usage: $0 --data-parent EXISTING_DIRECTORY [--min-free-mib 2048]"; }
while (($#)); do
  case "$1" in
    --data-parent) (($# >= 2)) || { usage >&2; exit 2; }; data_parent="$2"; shift 2 ;;
    --min-free-mib) (($# >= 2)) || { usage >&2; exit 2; }; min_free="$2"; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
[[ -n "$data_parent" && "$min_free" =~ ^[0-9]{1,9}$ ]] || { usage >&2; exit 2; }
min_free=$((10#$min_free))
failed=0
check() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then
    printf 'OK  %s\n' "$name"
  else
    printf 'MISSING/INVALID  %s\n' "$name"
    failed=1
  fi
}
debian13() {
  grep -Eq '^ID="?debian"?$' /etc/os-release && grep -Eq '^VERSION_ID="?13"?$' /etc/os-release
}
python_ready() {
  python3 -c 'import sys, sqlite3; assert sys.version_info >= (3,10) and sqlite3.sqlite_version_info >= (3, 22, 0)'
}
node_ready() {
  node -e 'const {DatabaseSync} = require("node:sqlite"); if (Number(process.versions.node.split(".")[0]) < 24 || !DatabaseSync) process.exit(1)'
}
data_directory() { [[ -d "$data_parent" && ! -L "$data_parent" ]]; }
disk_ready() {
  data_directory || return 1
  local free
  free="$(df -Pm -- "$data_parent" | awk 'NR==2 {print $4; exit}')"
  [[ "$free" =~ ^[0-9]+$ ]] && ((free >= min_free))
}
check 'Debian 13' debian13
check 'Python 3.10+ and SQLite 3.22+' python_ready
check 'Node.js 24+ with node:sqlite' node_ready
check 'Git' command -v git
check 'SSH client' command -v ssh
check 'systemctl' command -v systemctl
check 'Dedicated bastilla-agent account' id bastilla-agent
check 'Existing data parent directory (not symlink)' data_directory
check "Available space >= ${min_free} MiB" disk_ready
if ((failed)); then
  printf '%s\n' 'HOST_NOT_READY: resolve missing requirements before restoring. No settings were changed.'
  exit 1
fi
printf '%s\n' 'HOST_PREFLIGHT_REQUIREMENTS_MET: deployment, SSH reachability, model and data recovery still require verification.'
