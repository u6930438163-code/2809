# Bastilla backend on an owner-controlled Debian 13 host

The distribution image/core package and the web application are separate deployables. The core daemon uses an unprivileged dedicated account. This unit runs the existing Node application as `bastilla-agent`; it is not the daemon and does not provide a GPU or a full host by itself.

1. On a disposable build host verify the desired repository commit and build using the exact lockfile with Node version 24 and Bun version matching CI (`bun install --ignore-scripts --frozen-lockfile`, lint, tests and build); never run repository code as root. Verify dependencies and generated output. An owner can install Node from an authorized, verified source; this document does not run remote setup scripts.
2. Install the reviewed tree and dependencies under a root-owned, non-agent-writable directory `/opt/bastilla-os/releases/<full commit SHA>` with no `.env`, private data or credentials. Point `/opt/bastilla-os/current` at that release using an atomic, owner-controlled symlink replacement after checks. No automatic root installation is performed by the chat. The application must be able to read `server.ts`, `dist`, and `node_modules` from that tree.
3. Create an unprivileged account if absent: `sudo useradd --system --no-create-home --shell /usr/sbin/nologin --user-group bastilla-agent`. Do not add it to sudo, docker, or systemd-journal groups. A trusted owner retains standard root/sudo and installs authorized SSH Ed25519 public keys; never share private keys or open SSH without an access policy. Keep `/etc/bastilla-os` owner-only and copy the example to `/etc/bastilla-os/backend.env` chmod 0600. Set actual secrets locally, never in the repo or chat. Systemd reads the file as root before starting the process as the dedicated account.
4. Install the unit to `/etc/systemd/system/bastilla-os-backend.service`, run `sudo systemctl daemon-reload`, then `sudo systemctl enable --now bastilla-os-backend.service` only when the owner has authorized the deployment. Validate `systemctl is-active bastilla-os-backend` and `curl --fail http://127.0.0.1:3000/api/health`. Provide a TLS reverse proxy or authorized outbound relay; this unit binds loopback and does not expose a public listener by default. Firewall/TLS must be validated on the actual host.
5. Keep the durable state in `/var/lib/bastilla-os`, use the dedicated backup/recovery utility before any upgrade, and verify the actual provider, model and relay separately. Revert the symlink to the previous verified release and restart if compatible with data schema; restore a separate verified snapshot if an incompatible schema migration occurred. No local code or CI result proves that a production host exists.

The opt-in evolution supervisor performs only bounded local regression experiments and cannot install packages, change its permissions or publish code. The owner-controlled package/service administration engine is a separate local interface with explicit permission gates. No OpenAI API billing, Workers AI or Ollama are activated.

## ARS28-OS migration stage
Install the verified new core Debian package on a disposable Debian 13 first.
The package installs a socket-activated `ars28-os.service` with an unprivileged,
network-isolated process and `/run/ars28-os.sock` restricted to `ars28-client`.
The backend service has the supplementary client group and the fixed socket path.
When the socket is unavailable (such as AI Studio), explicit `ARS28 verify`
falls back to the same in-process solver with the application-host receipt;
it does not report systemd or Linux host capabilities falsely.
The existing web UI is preserved and shows proof details for actual execution
receipts. Ordinary natural language still uses the existing authorized pipeline.
No cached HOLD status grants or denies authorization: AACS remembers only
exact deterministic invalid inputs for 60 seconds, and reevaluates changes.
Before migrating, export the authorized state and make a verified WAL-consistent
backup; restore only to a separate disposable instance and compare counts.
Keep the existing URL/host and previous release untouched until an actual owner
VM and end-to-end migration test succeed.
