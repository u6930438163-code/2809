#!/bin/sh
# Invoked by virt-customize inside the digest-verified VM disk. Never run on host.
set -eu
[ -f /tmp/bastilla-os-core.deb ] && [ -f /tmp/bastilla-packages.list ] || exit 3
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get -y upgrade
# Package profile contains only validated Debian package names.
xargs -r apt-get -y install -- < /tmp/bastilla-packages.list
apt-get -y install /tmp/bastilla-os-core.deb
rm -f /tmp/bastilla-os-core.deb /tmp/bastilla-packages.list
# Cloud-init generates fresh SSH host keys at first boot. No administrator key is
# baked into the image; attach a reviewed NoCloud seed or provider cloud metadata.
rm -f /etc/ssh/ssh_host_*_key /etc/ssh/ssh_host_*_key.pub
cloud-init clean --logs --seed --machine-id
# Cloud SSH remains available only with cloud-init supplied public key; infrastructure services are opt-in.
for unit in nginx.service postgresql.service redis-server.service docker.service docker.socket libvirtd.service libvirtd.socket libvirtd-ro.socket libvirtd-admin.socket virtlockd.socket virtlogd.socket lxc.service clamav-freshclam.service; do
    systemctl disable "$unit" 2>/dev/null || true
    if systemctl is-enabled --quiet "$unit"; then echo "Unexpected enabled service: $unit" >&2; exit 1; fi
done
apt-get clean
