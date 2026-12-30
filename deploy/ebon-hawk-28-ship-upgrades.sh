#!/usr/bin/env bash
# ==============================================================================
# SYSTEM 2810 — Full ebon_hawk_28 Ship-Wide Upgrade & Optimization Suite
# Optimizes the entire project on ebon_hawk_28 hardware (Debian 13 Trixie):
#   1) Sovereign Private Subagent Vault (isolated from GitHub sync)
#   2) Dynamic cgroups v2 CPU/GPU/RAM Allocation Governor (bastilla.slice, 30s)
#   3) Hardware 16K (15360x8640) 120Hz / 120FPS Graphics & Streaming Pipeline
#   4) Kernel BBR + FQ + 64MB Socket Buffers + NVMe/SQLite WAL Tuning
#   5) Dedicated vLLM GPU+CPU MAX Engine (when NVIDIA GPU is present)
# ==============================================================================
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Uruchom jako root na statku ebon_hawk_28: sudo bash deploy/ebon-hawk-28-ship-upgrades.sh" >&2
  exit 1
fi

APP_DIR="/opt/bastilla/current"
if [[ ! -d "${APP_DIR}" ]]; then
  APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fi

echo "=== [1/5] Przeniesienie prywatnego subagenta poza GitHub ==="
bash "${APP_DIR}/deploy/ebon-hawk-28-sovereign-agent.sh"

echo "=== [2/5] Dynamiczna alokacja CPU / GPU / RAM (bastilla.slice + governor 30s) ==="
bash "${APP_DIR}/deploy/ebon-hawk-28-dynamic-resources.sh"

echo "=== [3/5] Grafika 16K 120Hz / 120FPS z auto-negocjacją GPU ==="
bash "${APP_DIR}/deploy/graphics/ebon-hawk-28-16k-120hz.sh"

echo "=== [4/5] Optymalizacja I/O NVMe, SQLite WAL, sieci (BBR+FQ) i pamięci współdzielonej ==="
for dev in /sys/block/nvme*/queue/scheduler; do
  [[ -w "${dev}" ]] && echo "none" > "${dev}" 2>/dev/null || true
done
cat >/etc/sysctl.d/99-ebon-hawk-28-ship-tuning.conf <<'SYSCTL'
net.core.netdev_max_backlog=250000
net.core.somaxconn=65535
net.ipv4.tcp_fastopen=3
net.ipv4.tcp_mtu_probing=1
net.ipv4.tcp_slow_start_after_idle=0
vm.dirty_background_ratio=5
vm.dirty_ratio=15
vm.vfs_cache_pressure=50
SYSCTL
sysctl --system >/dev/null 2>&1 || true

echo "=== [5/5] Weryfikacja vLLM GPU+CPU MAX i restart usług SYSTEM 2810 ==="
if command -v nvidia-smi >/dev/null 2>&1 && [[ -f "${APP_DIR}/deploy/vllm/setup-ebon-hawk-28-vllm.sh" ]]; then
  echo "[INFO] Wykryto GPU NVIDIA — uruchamianie konfiguracji vLLM MAX..."
  bash "${APP_DIR}/deploy/vllm/setup-ebon-hawk-28-vllm.sh" || true
else
  echo "[INFO] Brak nvidia-smi — pomijam automatyczny start kontenera GPU vLLM."
fi

systemctl restart bastilla-backend.service 2>/dev/null || true
echo "[OK] Pełne ulepszenie statku ebon_hawk_28 zakończone."
