#!/usr/bin/env python3
"""Owner-approved Debian 13 kernel development: build packages, never install."""
import argparse
import hashlib
import json
import os
import re
import resource
import subprocess
import tarfile
import time
from pathlib import Path

SHA = re.compile(r"[0-9a-f]{40}\Z")
REQUIRED = (
    "SECURITY", "SECURITY_YAMA", "SECURITY_LOCKDOWN_LSM", "SECCOMP", "SECCOMP_FILTER",
    "STRICT_KERNEL_RWX", "STRICT_MODULE_RWX", "STACKPROTECTOR_STRONG",
    "RANDOMIZE_BASE", "MODULE_SIG", "MODULE_SIG_ALL", "BPF_UNPRIV_DEFAULT_OFF",
)
SYMBOL = r"CONFIG_[A-Z0-9_]+"
VALUE = re.compile(r'(?:[ymn]|-?[0-9]+|0x[0-9a-fA-F]+|"[A-Za-z0-9._/+,:@% -]*")\Z')
MIN_FREE = 25 * 1024**3


def read_config(filename):
    if filename.is_symlink() or not filename.is_file() or filename.stat().st_size > 2**20:
        raise ValueError("Config must be a regular file <=1 MiB")
    values = {}
    for line in filename.read_text().splitlines():
        if m := re.fullmatch(rf"({SYMBOL})=(.*)", line):
            key, val = m.groups()
            if not VALUE.fullmatch(val):
                raise ValueError(f"Unrecognized or unsafe config value: {key}")
            if val.startswith('"') and (val[1:].startswith("/") or ".." in val):
                raise ValueError(f"External config source path rejected: {key}")
        elif m := re.fullmatch(rf"# ({SYMBOL}) is not set", line):
            key, val = m.group(1), "n"
        elif not line.strip() or line.startswith("#"):
            continue
        else:
            raise ValueError("Malformed kernel config line")
        if key in values:
            raise ValueError(f"Duplicate config definition: {key}")
        values[key] = val
    for name in REQUIRED:
        if values.get("CONFIG_" + name) != "y":
            raise ValueError(f"Kernel hardening requirement missing: CONFIG_{name}=y")
    for name in ("INITRAMFS_SOURCE", "CMDLINE"):
        if values.get("CONFIG_" + name, '""') != '""':
            raise ValueError(f"External initramfs or forced command line not allowed: CONFIG_{name}")
    for name in ("CMDLINE_OVERRIDE", "CMDLINE_FORCE"):
        if values.get("CONFIG_" + name) == "y":
            raise ValueError(f"Forced boot command line not allowed: CONFIG_{name}")
    return values


def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def env():
    return {"PATH": "/usr/bin:/bin", "HOME": os.environ.get("HOME", "/tmp"),
            "LANG": "C", "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null",
            "GIT_OPTIONAL_LOCKS": "0", "GIT_NO_REPLACE_OBJECTS": "1",
            "GIT_TERMINAL_PROMPT": "0"}


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), "-c", "core.hooksPath=/dev/null", "-c",
        "core.fsmonitor=false", *args], env=env(), stderr=subprocess.DEVNULL, timeout=30, text=True).strip()


def preflight(source, revision, config, output):
    if source.is_symlink() or config.is_symlink() or output.is_symlink():
        raise ValueError("Symlink paths denied")
    source = source.resolve(strict=True)
    config = config.resolve(strict=True)
    output = output.resolve()
    if not SHA.fullmatch(revision):
        raise ValueError("Full lowercase commit SHA is mandatory")
    if output.exists() or not output.parent.is_dir():
        raise ValueError("Output must be a new directory within an existing isolated workspace")
    if source == output or source in output.parents or output in source.parents:
        raise ValueError("Output must not overlap source")
    if Path(git(source, "rev-parse", "--show-toplevel")).resolve() != source:
        raise ValueError("Specify the root of a standalone clean source checkout")
    if git(source, "rev-parse", "HEAD") != revision or git(source, "status", "--porcelain", "--untracked-files=all"):
        raise ValueError("Source HEAD mismatch or dirty working tree")
    if git(source, "cat-file", "-t", revision) != "commit":
        raise ValueError("Pinned object is not a commit")
    for marker in ("Makefile", "Kconfig", "scripts/Kconfig.include"):
        if git(source, "cat-file", "-t", revision + ":" + marker) != "blob":
            raise ValueError("Source is not a kernel build tree")
    read_config(config)
    return source, config, output


def limit_child():
    resource.setrlimit(resource.RLIMIT_FSIZE, (3 * 1024**3, 3 * 1024**3))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def command(args, cwd, out, seconds, build_env=None):
    with out.open("ab") as log:
        proc = subprocess.Popen(args, cwd=cwd, env=build_env or env(), stdin=subprocess.DEVNULL,
            stdout=log, stderr=subprocess.STDOUT, start_new_session=True, preexec_fn=limit_child)
        try:
            if proc.wait(timeout=seconds):
                raise RuntimeError(f"Build subprocess failed: {args[0]}; see local log")
        except BaseException:
            try:
                os.killpg(proc.pid, 9)
            except ProcessLookupError:
                pass
            proc.wait()
            raise


def build(source, revision, config, output, jobs, minutes):
    import shutil
    if os.geteuid() == 0:
        raise ValueError("Build must be unprivileged")
    release = dict(line.split("=", 1) for line in Path("/etc/os-release").read_text().splitlines()
                   if "=" in line)
    if release.get("ID", "").strip('"') != "debian" or release.get("VERSION_ID", "").strip('"') != "13":
        raise ValueError("Build target requires a disposable Debian 13 host")
    if shutil.disk_usage(output.parent).free < MIN_FREE:
        raise ValueError("At least 25 GiB of free space required")
    if not all(shutil.which(x, path=env()["PATH"]) for x in ("git", "make", "gcc", "dpkg-buildpackage", "dpkg-deb")):
        raise ValueError("Required standard build tools absent")
    output.mkdir(mode=0o700)
    work = output / "source"
    work.mkdir(mode=0o700)
    log = output / "build.log"
    archive = output / "source.tar"
    deadline = time.monotonic() + 60 * minutes
    digest = sha(config)
    archive_env = env()
    with archive.open("xb") as stream:
        subprocess.run(["git", "-C", str(source), "archive", "--format=tar", revision],
                       env=archive_env, stdout=stream, stderr=subprocess.DEVNULL,
                       check=True, timeout=120, preexec_fn=limit_child)
    with tarfile.open(archive, "r:") as tar:
        tar.extractall(work, filter="data")
    archive.unlink()
    shutil.copyfile(config, work / ".config")
    if sha(work / ".config") != digest:
        raise ValueError("Input config changed during preflight")
    read_config(work / ".config")
    build_env = env()
    build_env["KBUILD_BUILD_USER"] = "bastilla-build"
    build_env["KBUILD_BUILD_HOST"] = "offline"
    command(["make", "olddefconfig"], work, log, min(600, max(1, int(deadline - time.monotonic()))), build_env)
    read_config(work / ".config")
    actual_config_hash = sha(work / ".config")
    command(["make", f"-j{jobs}", "bindeb-pkg"], work, log, max(1, int(deadline - time.monotonic())), build_env)
    packages = sorted(output.glob("*.deb"))
    if not packages or any(p.is_symlink() or not p.is_file() for p in packages):
        raise ValueError("Build emitted no regular Debian packages")
    if not any(p.name.startswith("linux-image-") for p in packages):
        raise ValueError("Kernel image package missing")
    evidence = {"source_commit": revision, "input_config_sha256": digest,
                "effective_config_sha256": actual_config_hash,
                "status": "built_not_installed_or_booted", "source_trust": "owner_reviewed_local_commit",
                "artifacts": [{"name": p.name, "bytes": p.stat().st_size, "sha256": sha(p)} for p in packages]}
    (output / "evidence.json").write_text(json.dumps(evidence, indent=2) + "\n")
    with (output / "SHA256SUMS").open("x") as stream:
        for item in evidence["artifacts"]:
            stream.write(f"{item['sha256']}  {item['name']}\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["check", "build"])
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--jobs", type=int, default=2, choices=range(1, 5))
    parser.add_argument("--minutes", type=int, default=45, choices=range(5, 121))
    parser.add_argument("--confirm-owner-reviewed-source", action="store_true")
    args = parser.parse_args()
    source, config, output = preflight(args.source, args.commit, args.config, args.output)
    if args.mode == "check":
        print("Preflight passed; no build/install/boot was run.")
        return
    if not args.confirm_owner_reviewed_source:
        parser.error("Build requires explicit owner review of this exact source and config")
    build(source, args.commit, config, output, args.jobs, args.minutes)


if __name__ == "__main__":
    main()
