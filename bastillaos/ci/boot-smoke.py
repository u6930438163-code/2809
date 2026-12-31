#!/usr/bin/env python3
"""Boot exact original ISO in BIOS/UEFI TCG guests without network/disks."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

PROOF = re.compile(rb"^BASTILLA_ORIGINAL_PROOF_V1 mode=(bios|uefi) kernel=([0-9][A-Za-z0-9.+_-]*) pid1=systemd backend=authenticated-loopback uid=([1-9][0-9]*) graphical=active sddm=observed plasma=(observed|not-observed) boot_id=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\r?$", re.M)
MAX_LOG = 32 * 1024 * 1024


def proof(evidence, mode, kernel_log):
    matches = list(PROOF.finditer(evidence))
    if len(matches) != 1 or matches[0][1].decode() != mode or b"Linux version " not in kernel_log:
        return None
    match = matches[0]
    return {"firmware": mode, "kernel": match[2].decode(), "pid1": "systemd",
            "backend": "authenticated-loopback", "service_uid": int(match[3]),
            "graphical_target": "active", "display_manager": "sddm", "plasma_process": match[4].decode(),
            "boot_id": match[5].decode(), "visible_gui_verified": False}


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def boot(iso, out, mode, timeout, ovmf_code, ovmf_vars):
    serial = out / (mode + "-serial.log")
    monitor = out / (mode + "-qemu.log")
    evidence = out / (mode + "-proof.log")
    command = ["qemu-system-x86_64", "-machine", "q35", "-accel", "tcg,thread=multi",
               "-cpu", "max", "-smp", "2", "-m", "4096", "-nic", "none",
               "-display", "none", "-serial", f"file:{serial}", "-serial", f"file:{evidence}",
               "-monitor", "stdio", "-boot", "order=d,menu=off", "-no-reboot", "-no-shutdown",
               "-drive", f"file={iso},media=cdrom,format=raw,readonly=on"]
    with tempfile.TemporaryDirectory(prefix="bastilla-original-qemu-") as tmp:
        if mode == "uefi":
            vars_copy = Path(tmp) / "vars.fd"
            shutil.copyfile(ovmf_vars, vars_copy)
            command += ["-drive", f"if=pflash,format=raw,readonly=on,file={ovmf_code}",
                        "-drive", f"if=pflash,format=raw,file={vars_copy}"]
        with monitor.open("xb") as log:
            proc = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=log,
                                    stderr=subprocess.STDOUT, start_new_session=True)
            try:
                begin = time.monotonic()
                next_enter = begin + 12
                while time.monotonic() - begin < timeout:
                    if proc.poll() is not None:
                        raise RuntimeError(f"{mode}: QEMU exited {proc.returncode}")
                    if any(p.exists() and p.stat().st_size > MAX_LOG for p in (serial, evidence, monitor)):
                        raise RuntimeError(f"{mode}: output exceeded safety cap")
                    content = serial.read_bytes() if serial.exists() else b""
                    status = evidence.read_bytes() if evidence.exists() else b""
                    if b"BASTILLA_ORIGINAL_FAILED stage=" in status:
                        raise RuntimeError(f"{mode}: guest rejected proof; inspect proof log")
                    result = proof(status, mode, content)
                    if result:
                        result["elapsed_seconds"] = round(time.monotonic() - begin, 1)
                        break
                    if b"Linux version " not in content and time.monotonic() >= next_enter:
                        proc.stdin.write(b"sendkey ret\n")
                        proc.stdin.flush()
                        next_enter += 15
                    time.sleep(2)
                else:
                    raise RuntimeError(f"{mode}: no valid original backend/desktop proof within {timeout}s")
            finally:
                proc.terminate()
                try:
                    proc.wait(10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(5)
        result["serial_sha256"] = digest(serial)
        result["proof_sha256"] = digest(evidence)
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("iso", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--timeout", type=int, default=540)
    parser.add_argument("--ovmf-code", type=Path, default=Path("/usr/share/OVMF/OVMF_CODE_4M.fd"))
    parser.add_argument("--ovmf-vars", type=Path, default=Path("/usr/share/OVMF/OVMF_VARS_4M.fd"))
    args = parser.parse_args()
    iso = args.iso.resolve(strict=True)
    out = args.output.resolve()
    if not iso.is_file() or not (0 < iso.stat().st_size < 16 * 2**30) or not 30 <= args.timeout <= 600:
        parser.error("ISO must be a regular file under 16 GiB and timeout 30-600 seconds")
    if any("," in str(x) or "\n" in str(x) for x in (iso, out, args.ovmf_code, args.ovmf_vars)):
        parser.error("Unsafe QEMU path")
    if not all(p.is_file() for p in (args.ovmf_code, args.ovmf_vars)):
        parser.error("Matching non-secure-boot OVMF code/variables required")
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    before = digest(iso)
    report = {"iso_sha256": before, "status": "FAILED", "boot_verified": False,
              "installation_verified": False, "secure_boot_verified": False,
              "visible_gui_verified": False, "real_model_inference_verified": False, "guests": []}
    try:
        for mode in ("bios", "uefi"):
            report["guests"].append(boot(iso, out, mode, args.timeout, args.ovmf_code, args.ovmf_vars))
        if digest(iso) != before:
            raise RuntimeError("ISO digest changed during boot tests")
        if report["guests"][0]["boot_id"] == report["guests"][1]["boot_id"]:
            raise RuntimeError("Both runs have identical guest boot ID")
        report.update(status="EXPERIMENTAL_ORIGINAL_LIVE_BOOT_VERIFIED", boot_verified=True)
    finally:
        (out / "boot-report.json").write_text(json.dumps(report, indent=2) + "\n")
        print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
