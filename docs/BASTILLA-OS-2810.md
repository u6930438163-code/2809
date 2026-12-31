# Bastilla OS 2810 — Autonomous Intelligence Edition

Experimental Debian 13 derivative. Existing SYSTEM 2810 GUI, MCP, models, memory and research modules remain separate from the OS build. No conversion of the current application into an independently booted host has been verified. This is a staged engineering release, not a finished production distribution.

## Implemented foundation

| Component | Real implementation | Current verification boundary |
|---|---|---|
| Distribution | `distro/bastilla-os/`: native Debian package, live-build ISO, signed Debian APT sources, verified base cloud image recipes, QCOW2/RAW, SSH public-key cloud-init, package profiles | Rootless DEB, seed tests and first successful core ISO build; actual VM boot and install tests pending |
| Host | `deploy/debian13/`: dedicated non-root backend systemd unit, loopback listener, root-managed release paths | Configuration; not a provisioned VM or host |
| Autonomous daemon | `deploy/daemon/`: SQLite WAL, leased idempotent jobs, bounded worker pool and local Unix socket | Queue/scheduler tests; actual systemd supervision and socket deployment must be exercised on normal Linux |
| Command engine | `command-engine/`: narrow local typed operations, owner approvals, audit, no unrestricted shell | Regression tests; not installed as root or publicly exposed |
| Continuous evolution | `continuous-evolution/`: actual bounded ASDNS/ARS-360 experiments, exact results and evidence, no automatic source changes; opt-in supervisor | Synthetic benchmark results only, no claim of whole-system speedup |
| Knowledge | `knowledge-engine/`: exact commit-pinned inventory of approved project paths, license indicator and metadata diff | Catalog tests; private project contents/history are not imported into public GitHub |
| Backup/migration | `backup/`, `migration/`: explicit private snapshots, SQLite online backup, integrity verification, separate restore, SSH host checks | Actual WAL recovery and corruption tests; no migration of a live external host |
| Kernel | `kernel/`: clean pinned source and non-root build preflight, restrictive config, output evidence | Validation tests; actual kernel package compilation and BIOS/UEFI boot remain unverified |
| Chat/MCP | `distribution_status`, `evolution_status`, explicit `evolution_run`; new Debian status pane within existing SI+ GUI | Local tool and regression tests; live relay and provider verification are separate |
| CI | `.github/workflows/bastilla-distro.yml`: exact SHA, public standard runner, bounded build, actual dpkg-derived SBOM and Debian CVE gate | No stable release or signing until completed install/boot and owner-controlled signing |

## Host prerequisites and next gates

An actual authorized Debian 13 VM or physical host with persistent SSD, SSH key access and appropriate resources is needed for systemd and long-running inference. Target 8 vCPU, 32 GB RAM, 200 GB SSD and suitable GPU are requirements, not measured resources. Do not equate an application container, Cloudflare Worker or a CI runner with a persistent owner-root server. No paid resources have been provisioned.

1. Build the core DEB as an unprivileged user; use the documented disposable build runner for ISO or cloud variant. Verify SHA-256, SBOM, CVE results and real BIOS/UEFI boot/installation on a new disposable VM disk. Do not install to an existing data disk.
2. Provision owner-controlled host only when a real authorized host exists. Install the core package; check the systemd queue service before exposing any integration. The backend and model require separate validated deployment; see `deploy/debian13/README.md`.
3. Confirm actual supported vLLM model IDs and Gemini availability; a relay HTTP 200 does not prove inference. Preserve the existing configured models; no Ollama or Workers AI, no separate OpenAI API billing.
4. Review relevant historical technical projects in private, pin commits, evaluate licenses, propose improvements, benchmark them against existing behavior. No public raw conversation history, credentials or private repository contents. Any owner-authorized changes should use normal Git review and rollback.
5. The local daemon executes bounded jobs independently of the browser while its actual host runs. The application supervisor runs reviewed regression experiments only when enabled, and its status is available through chat. It cannot grant itself access, install arbitrary packages, change root policies, or merge arbitrary model-generated code. Administrative deployment, kernel replacement and destructive or costly actions require separate owner authorization and tests.

## First experiment release

Do not label the current Debian image recipe or core package as stable until the full artifact and install/deployment checks complete. See the component README files for exact commands, limitations and evidence.

## First ISO build evidence — 2026-12-31

[GitHub Actions 52887772478](https://github.com/u6930438163-code/2809/actions/runs/52887772478) built `bastilla-os-2810-amd64.iso` from commit `44dd752ae85fee1a29e8e979133fca42e3a63c64`. The core-profile ISO had 831,504 2,048-byte sectors (1,702,920,192 bytes); its SHA-256 was `4460c446793253d85a33ba01576c6b8436bb196a03c70021a4d1460048cced04`. The build asserted BIOS and UEFI El Torito entries, installer files and the core package in the actual filesystem. The actual manifest contained 405 binary Debian packages. The original security gate reported 2,632 binary-package/CVE matches and zero blocking high/critical matches. This is not a claim of zero vulnerabilities. The image was not uploaded (storage cost protection) and the successful build was not an actual boot/installation test.

The next experimental build adds serial evidence from separate disposable QEMU BIOS and UEFI guests and explicitly verifies the daemon's local IPC. Public binary redistribution requires corresponding-source and package license compliance; see [Debian's vendor license guidance](https://www.debian.org/CD/vendors/legal). Do not use CI as an indefinite production VM.
