# Bastilla Autonomous Daemon (Debian 13)

A real, separate **Linux userspace service** for SYSTEM 2810. It is not a
simulated host, a replacement kernel, or an external AI provider. It does not
require an OpenAI API key, GPU, paid service, or internet access. It can run
continuously on an owned Debian 13 machine with systemd. The AI Studio preview
container is not this host and does not guarantee persistent systemd operation.

## What runs autonomously

- Durable SQLite WAL job queue, synchronized transactions, persistent pause.
- Priorities 0–9, optional UTC due time, FIFO order within equal priority/due
  time, worker pool of 1–4 (default 2), and input/storage quotas.
- Per-task lease token, bounded retries (1–5 total attempts), expired-lease
  recovery and backoff (up to 300 seconds). A stale completion is rejected.
- Caller-provided request ID for idempotent enqueue/retry. Reusing the ID with
  different parameters is a conflict.
- A local reminder creates a durable result in the private queue.
  It does **not** send an email, message or push notification.
- A SHA-256 text hash and a real local read-only system snapshot (CPU count,
  load, available bytes on the daemon state filesystem).
- systemctl supervision, graceful signal handling and automatic restart on
  service failure. Running jobs are allowed to finish when paused; the pause
  setting persists across service restarts.

Handlers are bounded, side-effect-free, and do not execute input text. The
guarantee is **durable at-least-once execution**, with a fenced committed
result; this is not exactly-once execution for arbitrary external operations.
No shell/eval, terminal, root authorization, network, GPU/model invocation,
arbitrary file traversal, third-party communications or self-modification.
This daemon is independent from the application's existing background loop
and plus-memory task database; it does not migrate or overwrite either.

The queue limits pending work to 500 records and total retained records to
10,000. It does not automatically delete user data. At the limit, an enqueue
fails explicitly; the administrator can arrange an approved export/archive
strategy rather than silently destroying history.

## Installation on a real authorized host

The packaged distro installer may already install these files. Otherwise
run the following as a Debian administrator **on the intended host** from
a trusted checkout. Do not execute this inside a shared preview container.

    sudo apt-get install -y --no-install-recommends python3
    if ! getent passwd bastilla-autonomous >/dev/null; then
      sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin bastilla-autonomous
    fi
    # Verify any pre-existing account has the dedicated non-root UID/GID and no login.
    getent passwd bastilla-autonomous
    getent group bastilla-autonomous
    sudo install -d -o root -g root -m 0755 /usr/libexec
    sudo install -o root -g root -m 0755 deploy/daemon/bastilla-autonomous.py /usr/libexec/bastilla-autonomous.py
    sudo install -o root -g root -m 0644 deploy/systemd/bastilla-autonomous.service /etc/systemd/system/bastilla-autonomous.service
    sudo systemctl daemon-reload
    sudo systemctl enable --now bastilla-autonomous.service
    systemctl show bastilla-autonomous.service --property=LoadState,ActiveState,SubState,MainPID --no-pager

systemd creates private directories under /var/lib/bastilla-autonomous
and /run/bastilla-autonomous. The latter contains the mode-0600 Unix socket
control.sock; there is no listener on a TCP port.
The database tasks.db is separate and mode 0600. Both client and server
check Linux kernel SO_PEERCRED. The authorized principals are the service
UID and local root only. No bearer key is needed or exposed, and the backend
or browser must not receive extra privileges merely to access the queue.
The service refuses to run as root. The unit denies network access, drops all
capabilities, prevents privilege escalation and constrains resources.

## Local operator CLI

Call the root-owned script under the dedicated service account (or as an
authorized local administrator with appropriate OS access):

    ctl() { sudo -u bastilla-autonomous /usr/bin/python3 /usr/libexec/bastilla-autonomous.py "$@"; }
    ctl status
    ctl enqueue reminder --request-id review-20261231-01 --text 'Review the technical report' --priority 6
    ctl enqueue system_snapshot --request-id snapshot-20261231-01 --priority 2
    ctl enqueue hash_text --request-id hash-20261231-01 --text 'abc'
    ctl list --limit 20
    ctl get JOB_UUID
    ctl stop
    ctl resume

Replace JOB_UUID with the actual returned UUID. Optional --due-at is an
integer UTC Unix timestamp (up to 366 days ahead); --max-attempts is 1–5.
For sensitive messages do not put credentials in the CLI or store them in
the queue. Basic secret-pattern checks cannot detect all secrets.

ctl stop is a durable pause, not a shutdown. To halt the process itself,
use the OS administrator's sudo systemctl stop bastilla-autonomous.service.
After restart, use ctl resume if it was previously paused.
ctl list shows IDs and metadata (not payloads); ctl get retrieves one
record and its actual result. Exit status and the JSON ok field indicate
success; a completion does not mean that an external message was sent.

For the existing Bastilla application/MCP diagnostics, a safe read-only
integration is process status (no payload access and no privilege grant):

    systemctl show bastilla-autonomous.service --property=LoadState,ActiveState,SubState,MainPID --no-pager

This reports the service process state only. Use ctl status on the host
to verify queue counts and scheduler state. Do not turn generic MCP shell
or chat prompts into privileged systemctl operations. Adding AI-powered
jobs in future requires separate typed handlers and explicit user approval,
not arbitrary execution of model-generated text.

## Verification

Run the standard-library tests as an unprivileged user on the checkout:

    PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s deploy/daemon -p 'test_*.py' -v
    sudo systemd-analyze verify /etc/systemd/system/bastilla-autonomous.service
    systemctl is-active bastilla-autonomous.service

Tests cover real SQLite processing, lease fencing/recovery, retries, priority,
concurrent claims, durable pause, idempotency, bounded data, scheduler and
peer authorization. A CLI/Unix-socket integration test starts a real daemon
process in temporary private directories, checks actual jobs and pause across
restart, and stops it. It explicitly skips only when run as root (the daemon
refuses root) or the environment forbids local Unix sockets. Do not mistake
a skip, a test fixture, or a compiled service definition for a deployed
Debian service.

The daemon must be actually installed and started on the authorized host;
none of these repository files imply that operation has already happened.
