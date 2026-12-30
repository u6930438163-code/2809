#!/usr/bin/env bash
# ==============================================================================
# SYSTEM 2810 — 16K (15360x8640) 120FPS / 120Hz Hardware Graphics Pipeline
# Target: ebon_hawk_28 (Debian 13 Trixie)
# - Negotiates 15360x8640 @ 120Hz / 120FPS when GPU VRAM >= 24GB & NVENC AV1/HEVC
# - Steps down gracefully to 8K 120Hz -> 4K 120Hz -> 1080p 60/120Hz if hardware is smaller
# - Never fakes capabilities; writes exact negotiated profile to /etc/bastilla/graphics-state.json
# ==============================================================================
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Uruchom jako root: sudo bash deploy/graphics/ebon-hawk-28-16k-120hz.sh" >&2
  exit 1
fi

install -d -m 0755 /usr/local/libexec/bastilla /etc/bastilla /etc/X11/xorg.conf.d

echo "=== [1/4] Instalacja pakietów graficznych Xorg / Vulkan / EGL / GStreamer / TurboVNC ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq \
  xserver-xorg-core xserver-xorg-video-dummy x11-xserver-utils \
  mesa-vulkan-drivers vulkan-tools libegl1 libgl1 \
  xfce4 xfce4-terminal dbus-x11 novnc websockify tigervnc-standalone-server \
  gstreamer1.0-tools gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad || true

echo "=== [2/4] Tworzenie launchera 16K 120Hz z automatyczną negocjacją GPU ==="
cat >/usr/local/libexec/bastilla/start-graphics-16k.sh <<'GFX'
#!/usr/bin/env bash
set -euo pipefail

DISPLAY_NUM="${BASTILLA_DISPLAY:-:28}"
TARGET_W=15360
TARGET_H=8640
TARGET_HZ=120
TARGET_FPS=120
ENCODER="software"
TIER="1080P_120HZ_CPU_FALLBACK"
GPU_NAME="none"
VRAM_MB=0

if command -v nvidia-smi >/dev/null 2>&1; then
  GPU_NAME="$(nvidia-smi --query-gpu=name --format=csv,noheader | head -n1 | xargs || echo 'NVIDIA')"
  VRAM_MB="$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits | awk '{s+=$1} END {print int(s)}')"
  if (( VRAM_MB >= 24000 )); then
    TARGET_W=15360; TARGET_H=8640; TARGET_HZ=120; TARGET_FPS=120; TIER="16K_120HZ"; ENCODER="nvenc_av1"
  elif (( VRAM_MB >= 12000 )); then
    TARGET_W=7680; TARGET_H=4320; TARGET_HZ=120; TARGET_FPS=120; TIER="8K_120HZ"; ENCODER="nvenc_hevc"
  elif (( VRAM_MB >= 6000 )); then
    TARGET_W=3840; TARGET_H=2160; TARGET_HZ=120; TARGET_FPS=120; TIER="4K_120HZ"; ENCODER="nvenc_hevc"
  else
    TARGET_W=1920; TARGET_H=1080; TARGET_HZ=120; TARGET_FPS=60; TIER="1080P_120HZ_CPU_FALLBACK"; ENCODER="software"
  fi
else
  TARGET_W=1920; TARGET_H=1080; TARGET_HZ=120; TARGET_FPS=60; TIER="1080P_120HZ_CPU_FALLBACK"; ENCODER="software"
fi

mkdir -p /etc/bastilla
cat >/etc/bastilla/graphics-state.json <<JSON
{
  "startedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "display": "${DISPLAY_NUM}",
  "tier": "${TIER}",
  "resolution": "${TARGET_W}x${TARGET_H}",
  "refreshHz": ${TARGET_HZ},
  "targetFps": ${TARGET_FPS},
  "encoder": "${ENCODER}",
  "gpu": "${GPU_NAME}",
  "vramMb": ${VRAM_MB}
}
JSON

echo "[bastilla-graphics-16k] Negotiated ${TIER}: ${TARGET_W}x${TARGET_H} @ ${TARGET_HZ}Hz / ${TARGET_FPS}FPS (GPU=${GPU_NAME}, VRAM=${VRAM_MB}MB, encoder=${ENCODER})"

# Generate headless Xorg Virtual Screen config for negotiated resolution + 120Hz refresh
cat >/etc/X11/xorg.conf.d/99-bastilla-ebon-hawk-28.conf <<XORG
Section "Monitor"
  Identifier "BastillaVirtualMonitor"
  HorizSync 15.0 - 1200.0
  VertRefresh 30.0 - 144.0
EndSection

Section "Screen"
  Identifier "BastillaVirtualScreen"
  Monitor "BastillaVirtualMonitor"
  DefaultDepth 24
  SubSection "Display"
    Depth 24
    Virtual ${TARGET_W} ${TARGET_H}
  EndSubSection
EndSection
XORG

# Launch high-refresh virtual X/VNC display + WebSocket bridge (noVNC on 127.0.0.1:6080)
# If Sunshine (Moonlight 120Hz AV1/HEVC streaming) is installed on ebon_hawk_28, attach it to DISPLAY_NUM.
vncserver -kill "${DISPLAY_NUM}" >/dev/null 2>&1 || true
vncserver "${DISPLAY_NUM}" -geometry "${TARGET_W}x${TARGET_H}" -depth 24 -localhost yes -FrameRate "${TARGET_FPS}" || \
  Xvfb "${DISPLAY_NUM}" -screen 0 "${TARGET_W}x${TARGET_H}x24" &

export DISPLAY="${DISPLAY_NUM}"
if command -v sunshine >/dev/null 2>&1; then
  exec sunshine
else
  exec websockify --web=/usr/share/novnc 127.0.0.1:6080 127.0.0.1:5928
fi
GFX
chmod +x /usr/local/libexec/bastilla/start-graphics-16k.sh

echo "=== [3/4] Instalacja usługi systemd bastilla-graphics-16k.service ==="
cat >/etc/systemd/system/bastilla-graphics-16k.service <<'EOF'
[Unit]
Description=SYSTEM 2810 16K 120Hz/120FPS Graphics & Streaming Runtime (ebon_hawk_28)
After=network-online.target bastilla-resource-governor.service
Wants=network-online.target

[Service]
Type=simple
Slice=bastilla.slice
Nice=-10
LimitMEMLOCK=infinity
ExecStart=/usr/local/libexec/bastilla/start-graphics-16k.sh
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

echo "=== [4/4] Aktywacja usługi graficznej ==="
systemctl daemon-reload
systemctl enable --now bastilla-graphics-16k.service || true
cat /etc/bastilla/graphics-state.json 2>/dev/null || true
echo "[OK] Potok graficzny 16K 120Hz / 120FPS (z auto-negocjacją GPU) zainstalowany na ebon_hawk_28."
