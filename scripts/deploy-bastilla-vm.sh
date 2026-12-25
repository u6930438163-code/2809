#!/usr/bin/env bash
# BASTILLA_OS · FIZYCZNA INSTALACJA W VM DEBIAN 12 (2809-OS ORBITAL)
# Wdraża demon Protokołu Awaryjnego Omega (OVR-2809), Pierścień BHR i Sferyczny Mesh (MOS)
# z zachowaniem ochrony VPN E2E (ECDH-P256 + HKDF-SHA256 + AES-256-GCM).

set -euo pipefail

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "[!] Uruchom ten skrypt z uprawnieniami root w docelowej VM Debian 12." >&2
  exit 1
fi

echo "[+] Inicjalizacja wdrożenia Bastilla_OS wewnątrz VM Statku 2809..."

# 1. Struktura katalogów z restrykcyjnymi uprawnieniami 0700
install -d -m 0700 /etc/bastilla /var/lib/bastilla/singularity /var/log/bastilla

# 2. Instalacja demona Protokołu Awaryjnego Omega (OVR-2809)
cat << 'EOF' > /usr/local/bin/bastilla-omega-daemon.py
#!/usr/bin/env python3
"""Bastilla_OS Autonomic Singularity & Omega Protocol Daemon (OVR-2809)."""

import json
import signal
import sys
import time
from datetime import datetime, timezone

RUNNING = True


def _handle_stop(signum, _frame):
    global RUNNING
    RUNNING = False
    print(f"[BASTILLA-OMEGA] Otrzymano sygnał {signum} — kontrolowane wygaszanie R=0.", flush=True)


signal.signal(signal.SIGTERM, _handle_stop)
signal.signal(signal.SIGINT, _handle_stop)


def main() -> int:
    epoch = 0
    print("[BASTILLA-OMEGA] Protokół awaryjny Omega (OVR-2809) aktywowany wewnątrz VM.", flush=True)
    while RUNNING:
        epoch += 1
        heartbeat = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "service": "bastilla-core.service",
            "protocol": "OVR-2809",
            "singularity": "R=0 (360/24=15)",
            "bhr": "ARMED_4PI_SR",
            "epoch": epoch,
        }
        try:
            with open("/var/lib/bastilla/singularity/heartbeat.json", "w", encoding="utf-8") as fh:
                json.dump(heartbeat, fh)
        except OSError as exc:
            print(f"[BASTILLA-OMEGA] Ostrzeżenie zapisu stanu: {exc}", file=sys.stderr, flush=True)
        time.sleep(15)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
EOF
chmod 0750 /usr/local/bin/bastilla-omega-daemon.py

# 3. Konfiguracja utwardzonej usługi systemd dla Bastilla_OS
cat << 'EOF' > /etc/systemd/system/bastilla-core.service
[Unit]
Description=Bastilla_OS Autonomic Singularity, Omega Protocol (OVR-2809) & Spherical Mesh
After=network-online.target vpn-e2e-gateway.service ars-360-guardian.service
Wants=vpn-e2e-gateway.service ars-360-guardian.service

[Service]
Type=simple
User=root
ExecStart=/usr/bin/python3 /usr/local/bin/bastilla-omega-daemon.py
Restart=always
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/bastilla/singularity /var/log/bastilla
UMask=0077

[Install]
WantedBy=multi-user.target
EOF

# 4. Aktywacja usługi w systemd
systemctl daemon-reload
systemctl enable bastilla-core.service
systemctl restart bastilla-core.service

echo "[+] Bastilla_OS wdrożony wewnątrz VM pomyślnie (bastilla-core.service · Osobliwość R=0 aktywna)."
