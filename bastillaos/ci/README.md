# Original BastillaOS native full-image proof

Only changing `bastillaos/ci/build-request.json` on
`bastillaos-original-2810` triggers the expensive public-runner ISO build.
Manual dispatch is optional; ordinary code pushes do not repeat it, and there
is no artifact upload or paid runner. The original complete KDE package list
and original branding are preserved. A disk preflight requires 20 GiB free;
insufficient capacity is a blocker, never a request for paid resources.

The actual packaged app, frontend/server build and npm security gate are
prerequisites. The full Debian ISO is built with original live-build recipe,
pinned Debian builder, signed archives, both BIOS/UEFI bootloaders. The ISO's
own squashfs dpkg database supplies the package inventory. Required native
package, KDE and SDDM packages must be present. The Debian security tracker
audit compares actual source-package versions and retains flags; a blocking
high/critical finding fails CI. This does not claim zero vulnerabilities or
verify every binary's exploitability.

The CI-only image includes a proof harness guarded by QEMU, boot=live and
bastilla.ci=1. It creates a unique random operator credential only in a fresh
live guest (never in the ISO or logs), and starts the actual original
bastillaos-system.service as the dedicated non-root service account. It checks
anonymous denial, authenticated frontend+backend API, real Linux account
inventory, no other agent accounts provisioned, root/agent route rejection,
actual loopback listener, graphical.target, SDDM process and observed
plasmashell. The harness stops with explicit failure codes. It does not run
model inference, launch other agents or alter real host disks.

QEMU TCG boots the exact read-only ISO twice with no NIC or writable disk
(except a disposable UEFI variable copy), validates the Linux serial log and
dedicated guest proof UART with distinct boot IDs, and hashes evidence. A valid
proof verifies the live backend and graphical service startup, not visual
rendering, interactive login, physical installation, Secure Boot, production
credentials or a real configured model. CI-specific ISO is not published.

## Target operating system update and post-boot proof

The `9998-bastillaos-apt-upgrade.hook.chroot` hook runs inside the marked,
disposable Debian 13 trixie live-build chroot before ISO packing. It refuses to
run on an unmarked/non-chroot host. APT refresh requires successful signed
indexes for trixie, trixie-updates and trixie-security, followed by actual
`apt-get --no-remove -y upgrade` (not dist-upgrade/full-upgrade, no unauthenticated
packages). It verifies no previously installed binary package disappears. Before
and after package-version hashes, updated version count, pending simulated regular
upgrades and APT's not-upgraded count are written to the target image at
`/usr/share/bastillaos/build-evidence/apt-upgrade.txt`. APT's not-upgraded count
is not ignored or treated as a security clean bill. The final image inspection
requires and validates this evidence, then independently audits the actual final
package inventory (live-build may change build-only packages after the hook).

The offline BIOS/UEFI QEMU guests verify the embedded APT evidence, actual
runtime sysctl settings for dmesg, kernel pointers and unprivileged BPF, active
UFW with default deny-incoming, plus enabled-state observations for the unattended
upgrade service and apt upgrade timer. This is post-boot runtime observation;
the guests deliberately have no network adapter and do not run a package upgrade.
A later installed system has its own update state and should be updated separately
by its owner. No commands here upgrade the user's computer or CI host.

A passing Debian CVE gate is **not zero vulnerabilities**. Review unknown urgency,
undetermined, missing source or release coverage and remaining pending updates;
the Debian tracker is source-version evidence, not proof of exploitability or
support lifecycle for every shipped binary.
