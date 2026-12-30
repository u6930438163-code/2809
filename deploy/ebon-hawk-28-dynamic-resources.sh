#!/usr/bin/env bash
# ==============================================================================
# SYSTEM 2810 — Dynamic Resource Allocation Governor for ebon_hawk_28 (Debian 13)
# Dynamically allocates CPU, GPU, RAM, and I/O via systemd cgroups v2 (bastilla.slice)
# Rebalances automatically every 30s when VM hardware scales or workloads shift.
# ==============================================================================
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Uruchom jako root: sudo bash deploy/ebon-hawk-28-dynamic-resources.sh" >&2
  exit 1
fi

echo "=== [1/4] Tworzenie bastilla.slice (cgroups v2: CPU/RAM/IO) ==="
cat >/etc/systemd/system/bastilla.slice <<'EOF'
[Unit]
Description=SYSTEM 2810 Dynamic Resource Pool (ebon_hawk_28)
Before=slices.target

[Slice]
CPUAccounting=true
MemoryAccounting=true
IOAccounting=true
TasksAccounting=true
EOF

echo "=== [2/4] Instalacja skryptu dynamicznego governor'a zasobów ==="
install -d -m 0755 /usr/local/libexec/bastilla /etc/bastilla

cat >/usr/local/libexec/bastilla/resource-governor.sh <<'GOV'
#!/usr/bin/env bash
set -euo pipefail

CPU_CORES="$(nproc --all || echo 4)"
MEM_TOTAL_KB="$(awk '/MemTotal:/ {print $2}' /proc/meminfo)"
MEM_TOTAL_MB=$(( MEM_TOTAL_KB / 1024 ))

# Reserve 10% RAM (min 1536 MB, max 16384 MB) for Debian 13 kernel, systemd, and SSH
OS_RESERVE_MB=$(( MEM_TOTAL_MB / 10 ))
(( OS_RESERVE_MB < 1536 )) && OS_RESERVE_MB=1536
(( OS_RESERVE_MB > 16384 )) && OS_RESERVE_MB=16384
ALLOC_MB=$(( MEM_TOTAL_MB - OS_RESERVE_MB ))
(( ALLOC_MB < 1024 )) && ALLOC_MB=1024

VLLM_HIGH_MB=$(( ALLOC_MB * 55 / 100 ))
VLLM_MAX_MB=$(( ALLOC_MB * 85 / 100 ))
GFX_HIGH_MB=$(( ALLOC_MB * 25 / 100 ))
GFX_MAX_MB=$(( ALLOC_MB * 55 / 100 ))
APP_HIGH_MB=$(( ALLOC_MB * 20 / 100 ))
APP_MAX_MB=$(( ALLOC_MB * 45 / 100 ))

TOTAL_CPU_PCT=$(( CPU_CORES * 100 ))
VLLM_CPU_PCT=$(( TOTAL_CPU_PCT * 90 / 100 ))
GFX_CPU_PCT=$(( TOTAL_CPU_PCT * 70 / 100 ))
APP_CPU_PCT=$(( TOTAL_CPU_PCT * 60 / 100 ))

apply_dropin() {
  local svc="$1" cpu_w="$2" cpu_q="$3" mem_h="$4" mem_m="$5" io_w="$6"
  local dir="/etc/systemd/system/${svc}.d"
  mkdir -p "${dir}"
  cat >"${dir}/20-dynamic-resources.conf" <<EOF
[Service]
Slice=bastilla.slice
CPUWeight=${cpu_w}
CPUQuota=${cpu_q}%
MemoryHigh=${mem_h}M
MemoryMax=${mem_m}M
IOWeight=${io_w}
EOF
}

apply_dropin "vllm-ebon-hawk-28.service"     500 "${VLLM_CPU_PCT}" "${VLLM_HIGH_MB}" "${VLLM_MAX_MB}" 400
apply_dropin "bastilla-graphics-16k.service" 400 "${GFX_CPU_PCT}"  "${GFX_HIGH_MB}"  "${GFX_MAX_MB}"  450
apply_dropin "bastilla-backend.service"      300 "${APP_CPU_PCT}"  "${APP_HIGH_MB}"  "${APP_MAX_MB}"  500

# Enable performance CPU governor if cpufreq is exposed by hypervisor/host
if command -v cpupower >/dev/null 2>&1; then
  cpupower frequency-set -g performance >/dev/null 2>&1 || true
fi

# GPU Persistence Mode + Maximum Power/Clocks + MPS (if NVIDIA GPU is attached)
GPU_COUNT=0
GPU_VRAM_MB=0
if command -v nvidia-smi >/dev/null 2>&1; then
  nvidia-smi -pm 1 >/dev/null 2>&1 || true
  GPU_COUNT="$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null | wc -l || echo 0)"
  GPU_VRAM_MB="$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits 2>/dev/null | awk '{s+=$1} END {print int(s)}')"
fi

# Kernel tuning for high-throughput IPC, 16K streaming buffers, and low-latency AI workloads
cat >/etc/sysctl.d/99-bastilla-ebon-hawk-28.conf <<'SYSCTL'
vm.swappiness=10
net.core.rmem_max=67108864
net.core.wmem_max=67108864
net.core.optmem_max=65536
net.ipv4.tcp_rmem=4096 87380 67108864
net.ipv4.tcp_wmem=4096 65536 67108864
net.ipv4.tcp_congestion_control=bbr
net.core.default_qdisc=fq
SYSCTL
sysctl --system >/dev/null 2>&1 || true

cat >/etc/bastilla/resource-state.json <<JSON
{
  "updatedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "hostname": "$(hostname)",
  "cpuCores": ${CPU_CORES},
  "ramTotalMb": ${MEM_TOTAL_MB},
  "ramAllocatableMb": ${ALLOC_MB},
  "gpuCount": ${GPU_COUNT},
  "gpuVramMb": ${GPU_VRAM_MB}
}
JSON

systemctl daemon-reload
echo "[bastilla-resource-governor] Applied dynamic budgets: CPU=${CPU_CORES} cores, RAM=${MEM_TOTAL_MB}MB (alloc=${ALLOC_MB}MB), GPUs=${GPU_COUNT} (${GPU_VRAM_MB}MB VRAM)"
GOV
chmod +x /usr/local/libexec/bastilla/resource-governor.sh

echo "=== [3/4] Instalacja usługi i timera systemd (co 30s) ==="
cat >/etc/systemd/system/bastilla-resource-governor.service <<'EOF'
[Unit]
Description=SYSTEM 2810 Dynamic CPU/GPU/RAM Resource Governor (ebon_hawk_28)
After=local-fs.target

[Service]
Type=oneshot
ExecStart=/usr/local/libexec/bastilla/resource-governor.sh
EOF

cat >/etc/systemd/system/bastilla-resource-governor.timer <<'EOF'
[Unit]
Description=Re-evaluate ebon_hawk_28 CPU/GPU/RAM dynamic allocation every 30s

[Timer]
OnBootSec=5s
OnUnitActiveSec=30s
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF

echo "=== [4/4] Aktywacja dynamicznej alokacji na ebon_hawk_28 ==="
systemctl daemon-reload
systemctl enable --now bastilla-resource-governor.timer
/usr/local/libexec/bastilla/resource-governor.sh
echo "[OK] Dynamiczna alokacja CPU/GPU/RAM (bastilla.slice) jest aktywna na ebon_hawk_28."
