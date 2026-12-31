#!/usr/bin/env python3
"""Root-only disposable live-VM test harness; application remains unprivileged."""
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request


def command(*args):
    return subprocess.run(args, text=True, capture_output=True, timeout=8, check=True).stdout.strip()


def active(unit):
    return subprocess.run(["systemctl", "is-active", "--quiet", unit],
                          timeout=5, check=False).returncode == 0


def request(path, token=None, body=None):
    if not path.startswith("/") or path.startswith("//"):
        raise ValueError("Invalid probe path")
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"} if body is not None else {}
    if token:
        headers["X-SVL-Native-Token"] = token
    req = urllib.request.Request("http://127.0.0.1:3000" + path, data=data, headers=headers)
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(req, timeout=5) as response:
            return response.status, response.read(1_048_576)
    except urllib.error.HTTPError as error:
        return error.code, error.read(1_048_576)


def fail(stage):
    print("BASTILLA_ORIGINAL_FAILED stage=" + stage, flush=True)
    raise SystemExit(1)


def main():
    if os.getuid() != 0:
        fail("harness-not-root")
    cmdline = Path("/proc/cmdline").read_text().split()
    if "boot=live" not in cmdline or "bastilla.ci=1" not in cmdline:
        fail("not-ci-live")
    if Path("/proc/1/comm").read_text().strip() != "systemd":
        fail("wrong-init")
    if Path("/etc/debian_version").read_text().strip().split(".")[0] != "13":
        fail("not-debian-13")
    print("BASTILLA_ORIGINAL_STAGE identity-ok", flush=True)

    # APT refresh runs in the build chroot; this offline guest verifies the
    # embedded evidence and actual runtime security defaults, not a network upgrade.
    apt_proof = Path("/usr/share/bastillaos/build-evidence/apt-upgrade.txt")
    try:
        if apt_proof.stat().st_size > 2048:
            fail("apt-proof-size")
        pairs = dict(line.split("=", 1) for line in apt_proof.read_text().splitlines())
        if (pairs.get("schema") != "BASTILLA_TARGET_APT_V1" or pairs.get("update") != "success"
                or pairs.get("upgrade") != "success-no-removals"
                or pairs.get("sources") != "trixie,trixie-updates,trixie-security"):
            fail("apt-proof-missing")
        counts = [int(pairs[k]) for k in ("updated_installed_versions", "pending_regular_upgrades", "not_upgraded_after")]
        if any(c < 0 for c in counts):
            fail("apt-proof-count")
        print(f"BASTILLA_ORIGINAL_STAGE apt-evidence-ok updated={counts[0]} pending={counts[1]} not-upgraded={counts[2]}", flush=True)
        for setting, required in (("kernel/dmesg_restrict","1"), ("kernel/kptr_restrict","2")):
            if (Path("/proc/sys") / setting).read_text().strip() != required:
                fail("runtime-sysctl")
        if int(Path("/proc/sys/kernel/unprivileged_bpf_disabled").read_text()) < 1:
            fail("runtime-bpf")
        print("BASTILLA_ORIGINAL_STAGE sysctl-runtime-ok", flush=True)
        # Observe UFW without changing it; startup may still be in progress.
        firewall = ""
        for _ in range(10):
            try:
                firewall = command("env","LC_ALL=C","ufw","status","verbose")
                if "Status: active" in firewall and "deny (incoming)" in firewall:
                    break
            except subprocess.SubprocessError:
                pass
            time.sleep(2)
        else:
            fail("runtime-firewall-not-observed")
        enabled = subprocess.run(["systemctl", "is-enabled", "--quiet", "unattended-upgrades.service"],
                                 timeout=5, check=False).returncode == 0
        timer = subprocess.run(["systemctl", "is-enabled", "--quiet", "apt-daily-upgrade.timer"],
                               timeout=5, check=False).returncode == 0
        print(f"BASTILLA_ORIGINAL_STAGE ufw-runtime-active unattended-enabled={str(enabled).lower()} apt-upgrade-timer-enabled={str(timer).lower()}", flush=True)
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        fail("runtime-security-evidence")

    # Real ephemeral credential only in the live overlay; never baked into the image,
    # never printed and never written over an existing user's configuration.
    cfg = Path("/etc/bastillaos/system.env")
    cfg.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    token = secrets.token_hex(32)
    try:
        fd = os.open(cfg, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    except FileExistsError:
        fail("existing-owner-config")
    with os.fdopen(fd, "w") as stream:
        stream.write("SVL_OPERATOR_TOKEN=" + token + "\nLLM_PROVIDERS=none\n"
                     "SVL_GIT_AUTO_SYNC=off\nSVL_GIT_AUTO_PUSH=off\n")
    try:
        command("systemctl", "start", "bastillaos-system.service")
    except (OSError, subprocess.SubprocessError):
        fail("service-start-failed")
    stage = "backend-not-ready"
    good = False
    for _ in range(35):
        try:
            if active("bastillaos-system.service"):
                user = command("systemctl", "show", "bastillaos-system.service", "-p", "User", "--value")
                pid = int(command("systemctl", "show", "bastillaos-system.service", "-p", "MainPID", "--value"))
                uid = int(command("id", "-u", "bastilla-system"))
                proc_uid = re.search(r"^Uid:\s+(\d+)", Path(f"/proc/{pid}/status").read_text(), re.M)
                if user != "bastilla-system" or uid <= 0 or not proc_uid or int(proc_uid[1]) != uid:
                    fail("backend-not-unprivileged")
                stage = "api-auth-unverified"
                unauthorized, _ = request("/")
                okay, html = request("/", token)
                status, payload = request("/api/agents/linux-accounts", token)
                root_block, _ = request("/api/kernel/command", token, {"command": "root grant"})
                legacy_block, _ = request("/api/triad/agent-messages", token)
                data = json.loads(payload)
                if unauthorized != 401 or okay != 200 or b"<html" not in html.lower() or status != 200:
                    continue
                if data.get("success") is not True or not isinstance(data.get("agents"), list):
                    continue
                if any(agent.get("provisioned") is not False for agent in data["agents"]):
                    fail("extra-agent-provisioned")
                if root_block != 403 or legacy_block != 403:
                    fail("privileged-or-agent-route-open")
                stage = "loopback-not-verified"
                listeners = command("ss", "-H", "-ltn", "sport = :3000").splitlines()
                if not listeners or any(not re.search(r"(?:^|\s)127\.0\.0\.1:3000(?:\s|$)", row) for row in listeners):
                    fail("non-loopback-listener")
                good = True
                break
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
        time.sleep(2)
    if not good:
        fail(stage)
    print("BASTILLA_ORIGINAL_STAGE authenticated-api-ok", flush=True)
    stage = "graphical-target-not-active"
    for _ in range(35):
        try:
            if active("graphical.target"):
                stage = "sddm-not-active"
                if active("display-manager.service") and command("systemctl", "show", "display-manager.service", "-p", "Id", "--value") == "sddm.service":
                    pid = int(command("systemctl", "show", "display-manager.service", "-p", "MainPID", "--value"))
                    if Path(f"/proc/{pid}/comm").read_text().strip() == "sddm":
                        plasma = subprocess.run(["pgrep", "-x", "plasmashell"], stdout=subprocess.DEVNULL,
                                                stderr=subprocess.DEVNULL, timeout=3).returncode == 0
                        mode = "uefi" if Path("/sys/firmware/efi").is_dir() else "bios"
                        print(f"BASTILLA_ORIGINAL_PROOF_V1 mode={mode} kernel={os.uname().release} pid1=systemd backend=authenticated-loopback uid={uid} graphical=active sddm=observed plasma={'observed' if plasma else 'not-observed'} boot_id=" + Path("/proc/sys/kernel/random/boot_id").read_text().strip(), flush=True)
                        return
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
        time.sleep(3)
    fail(stage)


if __name__ == "__main__":
    main()
