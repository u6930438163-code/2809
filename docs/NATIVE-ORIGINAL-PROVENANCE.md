# Original BastillaOS native source provenance

Original upstream: mmitek515-netizen/SVL_System
Coherent pre-reset full application: 3ff87872cb2aa5a9fd1724c839cb8bea2bc4dceb
Original bastillaos/ tree: 1657a00c5f6d14634a06e5053845720e07c9ca49
Later GUI-first replacement (3ec14824) and source 47e5614480e15f44ec46c639d26604b2abe42da6
are preserved upstream as history, not substituted for the full system. Both
later trees retain the exact same bastillaos/ tree but remove the full original
server/API and mismatch package.json with package-lock.json. The pre-reset
baseline retains the actual 5,556-line server, real React frontend,
apps and deterministic engine, and package/installer design. No CSS, layout,
SVG/branding or GUI appearance has been restyled by this change.

The complete pre-reset baseline passed a frozen npm install (298 packages),
TypeScript lint, real Vite frontend compilation (2258 modules), real server
bundle, static ISO contract and extracted Debian package smoke tests.
There is no claim of actual ISO boot, visible GUI, live provider, or VM login.

## Safe source import

Prefer a source-only branch rooted in the pinned upstream tree plus reviewed
patch, not a force push of upstream history. Exclude six generated
.aistudio/ artifacts from the new branch; leave them preserved in original
upstream history. No private state, credentials, data from local runtime,
node_modules, dist or generated package archives belong in a new branch.
The old automated workflows are preserved inert under docs/upstream-workflows;
the only active build workflow is manually triggered, public-runner-only,
read-only permissions, no upload and no scheduled/push deployments. The
original package build uses the same pinned lock and source. Package activation
is now explicit, authenticated and unprivileged. No additional agent is
provisioned, attached, or started by the package.

A filename/content pattern scan of all 248 tracked source files found no
high-confidence GitHub PAT, OpenAI key, Google API key, AWS access key or
private-key marker. This is not exhaustive secret detection. Source import
should exclude generated AI artifacts and undergo normal owner review.

## Import into repository 2809

Original root source commit: `3ff87872cb2aa5a9fd1724c839cb8bea2bc4dceb`, git tree `86cad73cbea6dae84975f34efd2664b75d160026`. The native `bastillaos/` subtree SHA `1657a00c5f6d14634a06e5053845720e07c9ca49` also matches later commit `47e5614`. The 2809 import preserves 227 original code/test/document files before patches, verified byte-for-byte Git tree `acd915878181120c53b57a936e2690ea7a9f9f89`. Excluded are generated AI Studio scratch artifacts, old active workflows (archived inert), IDE/devcontainer startup files, external agent profiles and the recorded data file `apps/raw_socket_rx_monitor/baza_danych_171026_rezonans_2.json` (excluded by original native defaults packaging); original upstream is untouched. Updated repository guidance replaces the old four-agent default. This is a new branch, not a reset of 2809.

The original historical app compiled (including Vite GUI, backend, package and runtime smoke). Existing source code is not itself proof of a live remote host. Only actual test results may be reported.

## Independent package isolation correction

The first DEB 1.1.0 was found to inherit missing Node packages when extracted under the repository. A second test outside the source tree reproduced `ERR_MODULE_NOT_FOUND @google/genai`. Version **1.1.1** fixes the complete dependency closure, including Google GenAI, MCP SDK, Zod and Fflate; validates resolution from the packaged module directory and extracts/runs all package tests outside the source checkout. The previous package is not a valid installation candidate.

## Security and owner setup revision 1.1.2

Independent source review identified unsafe legacy application path handling, symlink following and ambient operator-origin risks in generated previews. Version 1.1.2 adds strict local path boundaries and no-follow writes, sandboxed untrusted preview responses, exact loopback Host/port and Fetch Metadata checks, and disables arbitrary shell dispatch from the native web/API; the real owner's local OS terminal remains separate. It also adds the owner-only `bastillaos-setup` command for protected, exclusive random credential creation and optional explicit service enablement with live verification. It never provisions extra AI agents or prints credentials. OS and host-level CVEs still require the real ISO inventory; no claim that all vulnerabilities are absent. An isolated service account remains essential for concurrent filesystem writer risk.
