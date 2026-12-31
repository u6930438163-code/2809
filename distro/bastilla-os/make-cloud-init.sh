#!/usr/bin/env bash
# Create a unique, key-only NoCloud provisioning seed; private keys are refused.
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
pub=
out=
files_only=0
while [[ $# -gt 0 ]]; do
  case $1 in
    --ssh-key) [[ $# -ge 2 ]] || exit 2; pub=$2; shift 2 ;;
    --output) [[ $# -ge 2 ]] || exit 2; out=$2; shift 2 ;;
    --files-only) files_only=1; shift ;;
    *) echo 'Usage: make-cloud-init.sh --ssh-key PUBLIC_KEY --output DIRECTORY [--files-only]' >&2; exit 2 ;;
  esac
done
[[ -n $pub && -f $pub && -n $out ]] || { echo 'A public SSH key and output directory are required.' >&2; exit 2; }
command -v ssh-keygen >/dev/null || { echo 'Install openssh-client.' >&2; exit 3; }
[[ $(wc -c < "$pub") -le 16384 && $(wc -l < "$pub") -le 1 ]] || { echo 'Expected exactly one public SSH key.' >&2; exit 3; }
read -r type key _ < "$pub" || [[ -n ${key:-} ]]
[[ ${type:-} =~ ^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521))$ && ${key:-} =~ ^[A-Za-z0-9+/]+={0,2}$ ]] ||
  { echo 'Only one supported OpenSSH public key is accepted, never a private key.' >&2; exit 3; }
ssh-keygen -lf "$pub" >/dev/null || { echo 'Invalid SSH public key.' >&2; exit 3; }
if [[ $files_only -eq 0 ]]; then command -v cloud-localds >/dev/null || { echo 'Install cloud-image-utils or use --files-only.' >&2; exit 3; }; fi
mkdir -p -- "$out"
out=$(cd -- "$out" && pwd -P)
for name in user-data meta-data seed.iso; do [[ ! -e "$out/$name" && ! -L "$out/$name" ]] || { echo "Refusing overwrite: $name" >&2; exit 4; }; done
tmp=$(mktemp -d -- "$out/.seed.XXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
uuid=$(cat /proc/sys/kernel/random/uuid)
cat > "$tmp/meta-data" <<META
instance-id: bastilla-2810-$uuid
local-hostname: bastilla-2810
META
cat > "$tmp/user-data" <<USER
#cloud-config
hostname: bastilla-2810
manage_etc_hosts: true
disable_root: true
ssh_pwauth: false
ssh_deletekeys: true
users:
  - name: bastilla
    gecos: Bastilla administrator
    groups: [sudo]
    shell: /bin/bash
    lock_passwd: true
    sudo: ["ALL=(ALL) NOPASSWD:ALL"]
    ssh_authorized_keys:
      - "$type $key"
USER
if [[ $files_only -eq 0 ]]; then cloud-localds "$tmp/seed.iso" "$tmp/user-data" "$tmp/meta-data"; fi
ln -- "$tmp/meta-data" "$out/meta-data"
ln -- "$tmp/user-data" "$out/user-data"
if [[ $files_only -eq 0 ]]; then ln -- "$tmp/seed.iso" "$out/seed.iso"; fi
printf '%s\n' "NoCloud seed ready: $out. Attach only to the intended VM; never publish credentials."
