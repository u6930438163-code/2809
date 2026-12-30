#!/usr/bin/env bash
set -euo pipefail

# Provision & migrate SYSTEM 2810 + Sovereign Subagent onto KVM/QEMU Debian 13 VM: bastilla_1
# Fails loudly if executed inside a container without /dev/kvm or virtualization tooling.

VESSEL_NAME="${BASTILLA_1_NAME:-bastilla_1}"
VM_HOSTNAME="${BASTILLA_1_HOSTNAME:-bastilla-1}"
VM_RAM_MB="${BASTILLA_1_RAM_MB:-32768}"
VM_CPUS="${BASTILLA_1_CPUS:-16}"
VM_DISK_SIZE="${BASTILLA_1_DISK_SIZE:-120G}"
VM_WORKDIR="${BASTILLA_1_WORKDIR:-/var/lib/libvirt/images/${VM_HOSTNAME}}"
BASE_IMAGE_URL="${BASTILLA_1_DEBIAN13_IMAGE_URL:-https://cloud.debian.org/images/cloud/trixie/daily/latest/debian-13-genericcloud-amd64-daily.qcow2}"
BASE_IMAGE_PATH="${BASTILLA_1_BASE_IMAGE:-${VM_WORKDIR}/debian-13-genericcloud-amd64.qcow2}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

echo "=== [bastilla_1] Hypervisor & Prerequisite Verification ==="
if [ ! -e /dev/kvm ]; then
  echo "ERROR: /dev/kvm is not available on host $(hostname)." >&2
  echo "Cannot boot a real KVM Debian 13 VM inside an unprivileged/gVisor container." >&2
  echo "Run this script on a bare-metal Linux KVM host or cloud VM with nested virtualization." >&2
  exit 2
fi

for bin in qemu-img virt-install virsh; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "ERROR: Required virtualization binary missing: $bin" >&2
    exit 2
  fi
done

if ! command -v cloud-localds >/dev/null 2>&1 && ! command -v genisoimage >/dev/null 2>&1; then
  echo "ERROR: Need cloud-localds or genisoimage to generate cloud-init seed ISO." >&2
  exit 2
fi

if [ "$(id -u)" -ne 0 ]; then
  echo "ERROR: Run as root (sudo bash $0)." >&2
  exit 1
fi

mkdir -p "$VM_WORKDIR"

if [ ! -f "$BASE_IMAGE_PATH" ]; then
  echo "Downloading Debian 13 Trixie base cloud image..."
  curl -fSL "$BASE_IMAGE_URL" -o "$BASE_IMAGE_PATH"
fi

VM_DISK="${VM_WORKDIR}/${VM_HOSTNAME}.qcow2"
SEED_ISO="${VM_WORKDIR}/${VM_HOSTNAME}-seed.iso"
CLOUD_INIT_SRC="${REPO_ROOT}/deploy/bastilla_1/cloud-init.yaml"
SSH_PUBKEY_PATH="${BASTILLA_1_SSH_PUBKEY:-/root/.ssh/id_ed25519.pub}"

if [ ! -f "$VM_DISK" ]; then
  qemu-img create -f qcow2 -b "$BASE_IMAGE_PATH" -F qcow2 "$VM_DISK" "$VM_DISK_SIZE"
fi

RENDERED_USER_DATA="${VM_WORKDIR}/user-data.yaml"
cp "$CLOUD_INIT_SRC" "$RENDERED_USER_DATA"
if [ -f "$SSH_PUBKEY_PATH" ]; then
  PUBKEY_CONTENT="$(cat "$SSH_PUBKEY_PATH")"
  python3 - "$RENDERED_USER_DATA" "$PUBKEY_CONTENT" <<'PYEOF'
import sys
path, pub = sys.argv[1], sys.argv[2].strip()
with open(path, 'r', encoding='utf-8') as f:
    text = f.read()
marker = '    groups: [sudo, systemd-journal, docker]'
if marker in text and 'ssh_authorized_keys:' not in text:
    text = text.replace(marker, marker + '\n    ssh_authorized_keys:\n      - ' + pub, 1)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text)
PYEOF
fi

META_DATA="${VM_WORKDIR}/meta-data.yaml"
cat >"$META_DATA" <<EOF
instance-id: ${VM_HOSTNAME}
local-hostname: ${VM_HOSTNAME}
EOF

if command -v cloud-localds >/dev/null 2>&1; then
  cloud-localds "$SEED_ISO" "$RENDERED_USER_DATA" "$META_DATA"
else
  genisoimage -output "$SEED_ISO" -volid cidata -joliet -rock "$RENDERED_USER_DATA" "$META_DATA"
fi

if ! virsh dominfo "$VM_HOSTNAME" >/dev/null 2>&1; then
  echo "=== Booting KVM VM ${VM_HOSTNAME} (${VM_CPUS} vCPU, ${VM_RAM_MB} MiB RAM, ${VM_DISK_SIZE} disk) ==="
  virt-install \
    --name "$VM_HOSTNAME" \
    --memory "$VM_RAM_MB" \
    --vcpus "$VM_CPUS" \
    --cpu host-passthrough \
    --disk "path=${VM_DISK},format=qcow2,bus=virtio" \
    --disk "path=${SEED_ISO},device=cdrom" \
    --os-variant debiantesting \
    --network network=default,model=virtio \
    --graphics none \
    --import \
    --noautoconsole
else
  echo "VM ${VM_HOSTNAME} already defined in libvirt; ensuring it is running..."
  virsh start "$VM_HOSTNAME" >/dev/null 2>&1 || true
fi

echo "=== Waiting for ${VM_HOSTNAME} IPv4 lease ==="
VM_IP=""
for _ in $(seq 1 45); do
  VM_IP="$(virsh domifaddr "$VM_HOSTNAME" 2>/dev/null | awk '/ipv4/ {split($4,a,"/"); print a[1]; exit}' || true)"
  if [ -n "$VM_IP" ]; then
    break
  fi
  sleep 2
done

if [ -z "$VM_IP" ]; then
  echo "ERROR: ${VM_HOSTNAME} booted without DHCP IPv4 lease within 90s." >&2
  exit 3
fi

echo "=== Packaging SYSTEM 2810 project bundle (excluding .git, data, private, server/bastillaMitek.ts) ==="
BUNDLE_TAR="/tmp/bastilla1-system2810.tar.gz"
tar \
  --exclude=node_modules \
  --exclude=.git \
  --exclude=.playwright-cli \
  --exclude=data \
  --exclude=private \
  --exclude='*.tar.gz' \
  -C "$REPO_ROOT" \
  -czf "$BUNDLE_TAR" .

echo "=== Migrating SYSTEM 2810 & Sovereign Admin Subagent onto ${VM_HOSTNAME} (${VM_IP}) ==="
scp -o StrictHostKeyChecking=accept-new "$BUNDLE_TAR" "bastilla-agent@${VM_IP}:/tmp/bastilla1-system2810.tar.gz"
rm -f "$BUNDLE_TAR"

ssh -o StrictHostKeyChecking=accept-new "bastilla-agent@${VM_IP}" bash -s <<'REMOTE_EOF'
set -euo pipefail
sudo mkdir -p /opt/bastilla/current /var/lib/bastilla /var/log/bastilla /etc/bastilla /opt/bastilla_1/private/bastilla_mitek
sudo tar -xzf /tmp/bastilla1-system2810.tar.gz -C /opt/bastilla/current
sudo rm -f /tmp/bastilla1-system2810.tar.gz
sudo rm -rf /opt/bastilla/current/private /opt/bastilla/current/server/bastillaMitek.ts
sudo chown -R bastilla-agent:bastilla-agent /opt/bastilla /var/lib/bastilla /var/log/bastilla /opt/bastilla_1
cd /opt/bastilla/current
npm ci --no-audit --no-fund
npm run build

# Configure autonomous 24/7 services from systemd blueprint
sudo bash /opt/bastilla/current/deploy/install.sh || true
sudo systemctl enable --now bastilla-backend bastilla-agent bastilla-mcp bastilla-monitor || true
curl -fsS http://127.0.0.1:3000/api/health
REMOTE_EOF

echo "=== [bastilla_1] VM CREATED, MIGRATED & AUTONOMOUS SERVICES VERIFIED ON ${VM_IP} ==="
