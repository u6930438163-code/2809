# Debian 13 build verification

Pull requests touching the distro run source checks only on public-repository runners.
On reviewed changes to main, a bounded experimental core ISO build runs automatically on standard public-repository runners. A manual rerun is also available in Actions → **Bastilla Debian distribution** → **Run workflow**: select `main`, provide its exact 40-character commit SHA, and select **build_iso**. Uploading the large ISO remains opt-in (`upload_iso`) only after the owner has checked storage allowance. No deployment, tag, or release step.
It builds the core profile on a disposable hosted runner, with a pinned Debian 13 container,
and the privileged invocation is confined to the reviewed-main job. Do not copy it to
a shared or persistent self-hosted runner. Boundaries include an initial disk-space check,
a 43-minute Docker command limit, a 55-minute job limit, and optional seven-day artifact retention.

Successful uploads are experimental, unsigned artifacts. They include the ISO, Git revision,
package inventory extracted from the built filesystem, CycloneDX SBOM, Debian Trixie CVE
report under the security tracker data available at build time, and SHA-256 integrity file.
High or critical known Debian package matches block ISO upload; lower/unknown urgency is
reported where the tracker's Debian release entry identifies a match. This does not cover
application dependencies vendored outside dpkg, firmware outside Debian's tracker, or an external VM.
An ISO build and checksum do not establish that the image boots; no stable release is created.
To check transport integrity in the extracted artifact: `sha256sum -c SHA256SUMS`.
The checksum is not an authenticity signature.
