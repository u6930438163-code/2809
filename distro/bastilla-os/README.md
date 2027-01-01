# ARS28-OS / Bastilla OS 2810 — experimental Debian 13 derivative

This directory builds actual Debian 13 (trixie) **amd64** operating-system artifacts.
It is not a browser-based imitation of Linux. It uses Debian's signed package archives,
native Linux/systemd/apt, Debian live-build, and a real bastilla-os-core DEB containing
the repository's local autonomous daemon. The desktop is Xfce. No paid API,
Cloudflare inference, credentials, or model weights are embedded.

**Qualification:** source/build pipeline, not a released image. A successful build
produces EXPERIMENTAL_BUILD_ONLY metadata. It must not be declared a bootable stable
release until the resulting artifact actually boots through BIOS/UEFI as applicable,
the interactive installer succeeds in a disposable VM, and security checks pass.

## Profiles

| Profile | System |
|---|---|
| core | Debian console, native development tools, Bash, apt, systemd |
| desktop (default) | Xorg, Xfce, LightDM, Firefox ESR, audio, NetworkManager, development tools |
| server | Headless server tools, SSH installed but disabled in ISO until explicitly configured |

Additional opt-in profiles are `kde`, `gnome`, `ai-workstation`, `scientific`, `software-development`, `cloud-infrastructure`, `virtualization`, `cybersecurity`, `multimedia`, `network-administration`, and `full-infrastructure`. These are package manifests, not already-built images. `full-infrastructure` aggregates selected profiles with XFCE only; KDE/GNOME remain separate choices to avoid conflicting display managers. Network-facing infrastructure services are disabled in the built images until an owner explicitly configures them. Every chosen package must actually resolve from the signed Debian archive during build.

The cloud variants additionally contain cloud-init, QEMU guest tools and SSH.
The rootfs includes local derivative identity, key-only SSH policy, APT signature checks,
unattended security updates (without automatic reboot), wallpaper and a firewall example.
The example firewall is **not automatically applied**. The official Debian ID and
version remain debian / 13 to keep package/guest detection correct; branding
appears in /etc/bastilla-os-release, /etc/os-release when appropriate and the login
banner. The wallpaper is available for selection, not claimed as the default theme.

## 1. Check sources and build core DEB (unprivileged)

From the repository root on Debian:

    bash distro/bastilla-os/build.sh check
    bash distro/bastilla-os/build-core-deb.sh --output "$PWD/build/deb"
    dpkg-deb --info 'build/deb/bastilla-os-core_2810.0.2~ars28_all.deb'
    dpkg-deb --contents 'build/deb/bastilla-os-core_2810.0.2~ars28_all.deb'
    bash distro/bastilla-os/test-build.sh

The DEB requires the actual deploy/daemon/bastilla-autonomous.py and
deploy/systemd/bastilla-autonomous.service in the same source archive. It packages
the Python executable under Debian's /usr/libexec/, its service under
/usr/lib/systemd/system/, and a dedicated system user. The daemon runs locally
with systemd sandboxing, no paid inference configuration. Package installation
enables it for the next boot but does not start it as an unattended install side effect.
Uninstallation does not delete the user's state.

## 2. Live ISO with interactive Debian installer

Use a **disposable Debian 13 amd64** build VM/container. Do not use a production
machine: live-build mounts and chroots during build. It may require root and mount
capabilities unavailable in ordinary unprivileged containers. Allow ample temporary
storage (roughly 20–30 GB for desktop) and at least 4 GiB RAM.

Install prerequisites on that disposable builder only:

    sudo apt-get update
    sudo apt-get install live-build debootstrap xorriso squashfs-tools grub-pc-bin \
      grub-efi-amd64-bin isolinux syslinux-common debian-archive-keyring ca-certificates
    sudo bash distro/bastilla-os/build.sh iso --profile desktop \
      --output "$PWD/build/desktop" --confirm-disposable-host

Outputs include bastilla-os-2810-amd64.iso, .sha256, .packages.tsv and
.build-info.txt. The pipeline refuses missing BIOS/UEFI El Torito entries,
missing installer files or missing core DEB in the actual artifact package inventory.
It includes Debian's live installer (interactive: choose target disk manually).
Secure Boot assets are requested in Debian's documented auto mode but actual Secure Boot
compatibility is **unverified**. No disk is partitioned or formatted by the build script.
Use a fresh output directory for each profile; artifacts are never overwritten.
Do not install to a disk containing valuable data; test the installer on a separate VM.

The package inventory is extracted from the built live filesystem's actual dpkg database,
not just the requested package list. It records
binary_package, version, source_package, source_version as TSV.

## 3. QCOW2 and RAW cloud images

Prerequisites on a disposable Debian amd64 builder:

    sudo apt-get install guestfs-tools libguestfs-tools qemu-utils curl ca-certificates \
      openssh-client cloud-image-utils
    bash distro/bastilla-os/build.sh qcow2 --profile server --output "$PWD/build/server"
    bash distro/bastilla-os/build.sh raw --profile server --output "$PWD/build/raw"

The cloud build downloads Debian's official genericcloud amd64 qcow2 base through HTTPS,
verifies the independently pinned SHA-512 before inspecting or using the image, rejects
external backing files, then expands only new regular image files through libguestfs.
It installs native Debian packages and the actual core DEB inside the guest, clears
cloned machine IDs/cloud-init state and SSH host keys, locks root and converts to
sparse RAW when requested. A RAW image is compared byte-logically to its QCOW2 source.
No privileged host disk path is supplied to the VM image tooling.

The pinned source SHA-512 is from Debian's official manifest checked on 2026-12-31.
Debian cloud images may publish **unsigned** checksum manifests; this verification is
not an OpenPGP signature claim. A new point release may update the latest path and
cause a deliberate digest mismatch. Review the official
[Debian cloud manifest](https://cdimage.debian.org/images/cloud/trixie/latest/SHA512SUMS),
obtain and independently validate the intended image's digest, then pass:

    bash distro/bastilla-os/build.sh qcow2 --profile server --output "$PWD/build/server-new" \
      --base-sha512 REVIEWED_128_HEX_DIGEST

Do not blindly trust a replaced digest or bypass verification. Package repositories are
the current signed Debian archives; this is a traceable build recipe, not a claim of
bit-for-bit reproducibility. Actual disk boot, cloud-init and image resize still require
VM qualification (especially libguestfs/virtualization capability on the builder).

### Create an operator-specific NoCloud seed

Use your own existing **public** SSH key only:

    bash distro/bastilla-os/make-cloud-init.sh --ssh-key ~/.ssh/id_ed25519.pub \
      --output "$PWD/build/seed"

A fresh instance ID and metadata/user-data plus seed.iso are written locally.
Attach it as a CD-ROM to the intended new VM. The cloud image contains no preset
password and no operator key shared across machines.
The installed VM's bastilla administrator uses the provided key with sudo;
cloud-init disables root and password SSH. --files-only creates the two NoCloud
metadata files without a seed ISO. Keep provisioning output private.

## 4. Boot/test in a disposable VM (not automatic)

Verify the artifact checksum from its output directory:

    sha256sum --check bastilla-os-2810-amd64.iso.sha256

Use a fresh VM disk, never a device such as /dev/sda. With installed QEMU:

    qemu-img create -f qcow2 disposable-install-test.qcow2 24G
    qemu-system-x86_64 -accel tcg -m 4096 -smp 2 \
      -cdrom bastilla-os-2810-amd64.iso -boot d \
      -drive file=disposable-install-test.qcow2,if=virtio,format=qcow2 -nic none

For UEFI use the builder's installed OVMF code and a **copy** of the matching VARS
firmware (paths vary with Debian OVMF packaging), and the same disposable disks.
For QCOW2/RAW use a disposable copy of the output and attach the seed; configure
network access only if desired. The evaluation must record actual boot logs and
the ability to sign in, apt update, systemd, daemon state, desktop/terminal and
interactive installer operation. Test before enabling automatic security updates
or external services on a real machine.

Inspect installed guest only:

    cat /etc/bastilla-os-release
    cat /etc/os-release
    dpkg-query -W bastilla-os-core
    systemctl status bastilla-autonomous.service
    systemctl cat bastilla-autonomous.service

No remote service, whole-machine replacement, published release or paid provider is
authorized by running a build. Distribution outside your own machines requires
license/redistribution review, especially local project code and non-free firmware,
and source obligations for any copyleft package.

References: [Debian trixie live-build config](https://manpages.debian.org/trixie/live-build/lb_config.1.en.html),
[Debian Live Manual](https://live-team.pages.debian.net/live-manual/html/live-manual.en.html),
[virt-resize](https://manpages.debian.org/trixie/guestfs-tools/virt-resize.1.en.html),
[virt-customize](https://manpages.debian.org/trixie/guestfs-tools/virt-customize.1.en.html).


## ARS28-OS stage 1
The core DEB now also installs the actual compiled ARS28-VERIFIED engine, a
local socket-activated process and AACS negative-evidence cache. The existing
Debian base, original daemon, existing operator UI and rollback path remain.
Install Debian esbuild and Node.js for a rootless package build (or use the
repo's lockfile dependency). It is not a new kernel or a simulation of one.
Run `ars28ctl` with a single JSON request on standard input, for example
`printf '%s\n' '{"question":"ARS28 status"}' | ars28ctl`.
On a real provisioned host the backend has access through the restricted
Unix socket. Rootless managed environments may prohibit even socket binding;
the GitHub test requires a real Unix socket and does not skip on EPERM.
The ISO build must be observed separately; source checks do not prove boot.
