# Debian 13 build verification

Pull requests touching the distro run source checks only on public-repository runners.
On reviewed changes to main, a bounded experimental core ISO build runs automatically on standard public-repository runners. A manual rerun is also available in Actions → **Bastilla Debian distribution** → **Run workflow**: select `main`, provide its exact 40-character commit SHA, and select **build_iso**. Uploading the large ISO remains opt-in (`upload_iso`) only after the owner has checked storage allowance. No deployment, tag, or release step.
It builds the core profile on a disposable hosted runner, with a pinned Debian 13 container,
and the privileged invocation is confined to the reviewed-main job. Do not copy it to
a shared or persistent self-hosted runner. Boundaries include an initial disk-space check,
profile-dependent bounded Docker timeout (43–72 minutes), a 100-minute overall job limit, and optional seven-day artifact retention.

Successful uploads are experimental, unsigned artifacts. They include the ISO, Git revision,
package inventory extracted from the built filesystem, CycloneDX SBOM, Debian Trixie CVE
report under the security tracker data available at build time, and SHA-256 integrity file.
The audit groups binary packages sharing an identical source package and source version.
Each CVE/source-version combination is assessed once; the binary names and versions remain
in its record. The report distinguishes:
- affected source-version matches, grouped by Debian urgency (including unknown);
- fixed at the installed source version (Debian version ordering, including epochs);
- not affected according to tracker evidence, including the resolved version zero marker;
- Debian unimportant, explicitly retained rather than asserted to affect shipped binaries;
- undetermined, explicit unsupported tracker states, and no release-specific claim.

High/critical affected matches or high/critical undetermined/unsupported entries block
the artifact gate. Debian's urgency modifier markers are normalized; no-DSA, ignored,
and postponed records are retained, not used to suppress matches. Unknown urgency,
missing release metadata and sources absent from the tracker remain visible review
flags rather than a blanket clean verdict. The output schema v2 includes SHA-256 hashes
of the input TSV and tracker snapshot, the deterministic summary and all assessments,
plus source-coverage details. `findings` contains affected matches only.

The tracker JSON alone is not an authoritative check of all packages' continued security
support. Consult the Debian `debian-security-support` package and release support notices
separately. A source-version match is not proof of affected code in every associated binary;
the scan does not cover application dependencies vendored outside dpkg, firmware outside
Debian's tracker, or an external VM. [Debian tracker methodology](https://security-team.debian.org/security_tracker.html).
An ISO build and checksum do not establish that the image boots; no stable release is created.
To check transport integrity in the extracted artifact: `sha256sum -c SHA256SUMS`.
The checksum is not an authenticity signature.

## Real live-boot verification

The ISO build includes a read-only live-QEMU proof unit (guarded by guest
virtualization and boot=live). It validates Linux/systemd and asks the running
unprivileged daemon for its real scheduler status through the local Unix socket.
The CI runner boots the exact ISO twice, via QEMU TCG BIOS and non-Secure-Boot
OVMF UEFI, without a network adapter, writable guest disk, host device, SSH or
inference key. The only writable firmware storage is a disposable copy of OVMF
variables. Missing proof, a boot failure, mismatched firmware, repeated boot ID
or changed ISO hash fails CI. Serial transcripts and JSON report attach to the
same optional output artifacts. An isolated read-only boot can still run when the audit gate fails; a failed audit still blocks distribution. Boot success does not prove installation,
Secure Boot, GPU/inference, or any physical machine.

To repeat on a disposable Ubuntu runner:
```bash
sudo apt-get install --no-install-recommends qemu-system-x86 ovmf
python3 distro/bastilla-os/ci/boot_smoke.py /path/to/bastilla-os-2810-amd64.iso /new/local/proof-directory
```

GitHub's release assets support individual files strictly smaller than 2 GiB
with no total release size or bandwidth cap. For authorized experimental public
distribution, publish only a SHA-pinned ISO with passing CVE and real boot gates
as an explicitly labelled prerelease; attach SHA256SUMS, actual SBOM,
CVE report, git revision and boot report/checksums. Never use paid LFS or
mark as stable. See https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases#storage-and-bandwidth-quotas .

Public binary publication also requires reviewing and fulfilling every included
package license, including Debian's corresponding-source requirements and
non-free-firmware terms. The checksum and source recipe alone are not necessarily
sufficient for redistribution. No release is automatically published by the
workflow. See https://www.debian.org/CD/vendors/legal .

Pushes to main gate the compact core profile only. Manual workflow dispatch can
explicitly choose one of the catalogued desktop (including KDE/GNOME), server,
AI/scientific, development, infrastructure or other profiles. Larger profiles
use the same source/CVE/QEMU gates with bounded runtime and a preflight disk
minimum. A runner lacking sufficient free disk fails rather than falling back to
a paid machine. A boot of a desktop profile verifies live OS and daemon startup,
not a GUI session, installer completion, or all optional application features.
ISO size above 2 GiB prevents publication as a single GitHub release asset;
the boot smoke script still accepts local regular ISO files under 16 GiB.
QCOW2/RAW remain explicit local build commands on a suitably provisioned host;
their actual creation and boot are not inferred from ISO CI.

Following the first real BIOS run (job 163740550670), which reached the
Debian login prompt but timed out awaiting proof, CI uses a separate ttyS1
UART for proof and leaves kernel/getty output on ttyS0. The proof process runs
directly as the daemon's dedicated user, removing the previous runuser/PAM
startup race. Each IPC/status call has a bounded kill deadline. Proof-stage
diagnostics and explicit failure messages contain no private daemon reply.
A valid marker must appear on the dedicated UART, with the Linux banner on
the separate kernel serial log. Both transcripts are hashed after guest
termination. This improves evidence capture; it does not convert the earlier
failed run into a pass.

The second BIOS attempt (job 163749314317) reached a clean dedicated proof
channel and functioning daemon CLI, but correctly failed its status check:
the daemon's authenticated IPC response is an envelope with the status under
`result`, not at the top level. The proof now uses the same standalone strict
validator exercised against real Handler/Control/Scheduler/SQLite output and,
when Unix sockets are permitted, the actual daemon CLI. It requires the success
envelope, a running scheduler with concurrency 2, SQLite WAL, no scheduler
error, and unpaused fresh state. Invalid/missing fields, duplicate keys and
malformed replies fail closed. No earlier VM run is retroactively passed.

## Explicit native desktop build

The Bastilla-only workflow runs an ISO build on pushes that change the checked-in
`ci/build-request.json` manifest. Ordinary code pushes no longer rebuild a
large ISO. The initial request selects desktop once; future authorized builds
can use workflow_dispatch if available or deliberately update that manifest.
No ISO upload happens on push. The sandboxed build checks runner disk space,
uses the ordinary public Linux runner and does not request paid storage.

Desktop/KDE/full-infrastructure builds check the installed ISO package
inventory for native Plasma 6, SDDM, Dolphin, Konsole, Kate, the local
Cockpit packages and the Bastilla core. The report retains actual package
versions. BIOS and UEFI still need the existing kernel + systemd + actual
daemon IPC proof. An independent third UART additionally records the running
guest graphical.target, actual SDDM display-manager service and its real
process, plus whether plasmashell was observed. The two proof records must
have the same guest boot ID. The guest service is Type=simple so it cannot
deadlock graphical.target waiting for itself. This verifies desktop service
startup, not a visible desktop, logged-in graphical user session, rendering,
interactive applications, installation or Secure Boot. A missing proof fails
the desktop gate. No screenshot is manufactured.
