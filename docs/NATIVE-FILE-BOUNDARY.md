# Native application file / browser boundary

Scope: native operator service, original GUI layout retained. Application IDs must
match the same restricted syntax as creation. File access stays below the named
application/export directory and rejects dot segments, hidden paths, symlink
components, and non-regular files. Write helpers reject multiple hard links and
open without following the final symlink before truncating. This does not claim
race-proof protection against a different local process with arbitrary simultaneous
write access to the application directory: use the packaged service permission
boundary and do not share its writable state directory with untrusted writers.

Preview HTML is isolated with a response CSP sandbox (also on directly opened
assets). Only reviewed, immutable bundled index HTML for the original HyperCom
interface and desktop status interface receives an exception based on exact
SHA-256 bytes, to preserve its legitimate local API access. Editing those bytes
removes the exception until explicitly reviewed and updated by a maintainer.
Generated/edited application previews still run their scripts and forms but cannot
access the owner GUI as same-origin script. Sensitive owner API requests reject
same-site cross-origin browser context and mismatched local-port Host headers.
A sandbox is a browser boundary, not a Linux VM or proof of host isolation.

Native mode refuses arbitrary shell from legacy web and chat dispatch; actual
unprivileged local terminal remains available to the owner. This is separate from
the existing protected operator approval workflow and local OS security settings.
No remote probing or host actions are needed to verify the local validation tests.

Tests: `node --import tsx --test tests/local-file-boundary.test.mjs tests/native-operator-boundary.test.mjs`.
