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
