FROM debian:13-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      ca-certificates \
      cpio \
      debootstrap \
      dpkg-dev \
      gnupg \
      debian-archive-keyring \
      dosfstools \
      grub-common \
      grub-efi-amd64-bin \
      grub-pc-bin \
      isolinux \
      live-build \
      mtools \
      squashfs-tools \
      syslinux \
      syslinux-common \
      xz-utils \
      zstd \
      xorriso \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build
