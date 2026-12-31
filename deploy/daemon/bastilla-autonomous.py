#!/usr/bin/env python3
"""Bastilla autonomous local job daemon. No shell, model instructions, or network.

The queue and pause state survive restarts. A lease is a fencing token, not an
exactly-once execution guarantee: handlers must be idempotent and side-effect
free. The authenticated Unix control socket is separate from application MCP.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import errno
import fcntl
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import signal
import socket
import socketserver
import sqlite3
import stat
import struct
import threading
import time
import uuid

STATE_DIR = "/var/lib/bastilla-autonomous"
SOCKET_PATH = "/run/bastilla-autonomous/control.sock"
MAX_REQUEST = 16 * 1024
MAX_REPLY = 256 * 1024
MAX_STORED = 10_000
MAX_PENDING = 500
KINDS = {"reminder", "hash_text", "system_snapshot"}
LOG = logging.getLogger("bastilla-autonomous")


class RequestError(Exception):
    """Public error codes contain no task payload or secrets."""


def fail(code: str):
    raise RequestError(code)


def compact(value) -> str:
    return json.dumps(value, ensure_ascii=True, separators=(",", ":"), sort_keys=True, allow_nan=False)


def int_field(value, low: int, high: int) -> int:
    if type(value) is not int or not low <= value <= high:
        fail("INVALID_INTEGER")
    return value


def validate_payload(kind: str, payload: object) -> dict:
    if not isinstance(payload, dict) or kind not in KINDS:
        fail("UNSUPPORTED_JOB")
    if kind == "system_snapshot":
        if payload:
            fail("INVALID_PAYLOAD")
        return {}
    if set(payload) != {"text"} or not isinstance(payload["text"], str):
        fail("INVALID_PAYLOAD")
    text = payload["text"]
    if not text.strip() or len(text.encode("utf-8", errors="strict")) > 4096 or "\0" in text:
        fail("INVALID_PAYLOAD")
    # This database is not a credentials vault. Reject obvious token/password
    # dumps; never claim that a pattern check recognizes every kind of secret.
    if re.search(r"-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+/-]{20,}|\b[A-Z0-9_]*(?:API_KEY|AUTH_TOKEN|PASSWORD|SECRET|ACCESS_TOKEN|REFRESH_TOKEN)\s*[:=]\s*['\"]?[^\s'\"]{12,}", text, re.I):
        fail("CREDENTIAL_PATTERN")
    return {"text": text}


def own_private_dir(path: Path) -> None:
    path.mkdir(parents=True, mode=0o700, exist_ok=True)
    st = path.lstat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077:
        raise RuntimeError("PRIVATE_DIRECTORY_REQUIRED")


class Queue:
    """SQLite WAL, one connection per operation and transactional lease fencing."""

    def __init__(self, path: Path, now=time.time):
        own_private_dir(path.parent)
        # Precreate before SQLite to prevent accidental world-readable DB or
        # symlink redirection. The service owns this private state directory.
        fd = os.open(path, os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        try:
            st = os.fstat(fd)
            if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077:
                raise RuntimeError("PRIVATE_DATABASE_REQUIRED")
        finally:
            os.close(fd)
        self.path = path
        self.now = now
        with self.connect() as db:
            if db.execute("PRAGMA journal_mode=WAL").fetchone()[0] != "wal":
                raise RuntimeError("WAL_REQUIRED")
            db.executescript("""
              CREATE TABLE IF NOT EXISTS queue (
                id TEXT PRIMARY KEY, request_key TEXT NOT NULL UNIQUE,
                request_digest TEXT NOT NULL, kind TEXT NOT NULL,
                payload TEXT NOT NULL, priority INTEGER NOT NULL,
                available_at REAL NOT NULL, created_at REAL NOT NULL,
                status TEXT NOT NULL CHECK(status IN ('queued','running','done','failed')),
                attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL,
                lease_token TEXT, lease_until REAL, finished_at REAL,
                result TEXT, error_code TEXT
              );
              CREATE INDEX IF NOT EXISTS queue_claim ON queue(status,available_at,priority,created_at);
              CREATE INDEX IF NOT EXISTS queue_lease ON queue(status,lease_until);
              CREATE TABLE IF NOT EXISTS daemon_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
              INSERT OR IGNORE INTO daemon_settings(key,value) VALUES ('paused','0');
            """)

    def connect(self):
        db = sqlite3.connect(self.path, isolation_level=None, timeout=5.0)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA busy_timeout=5000")
        db.execute("PRAGMA synchronous=FULL")
        return ClosedConnection(db)

    @staticmethod
    def public(row, detail=False) -> dict:
        item = {key: row[key] for key in ("id", "kind", "status", "priority",
                "available_at", "created_at", "attempts", "max_attempts", "finished_at", "error_code")}
        if detail:
            item["payload"] = json.loads(row["payload"])
            item["result"] = None if row["result"] is None else json.loads(row["result"])
        return item

    def enqueue(self, request: dict) -> dict:
        if set(request) - {"action", "request_id", "kind", "payload", "priority", "due_at", "max_attempts"}:
            fail("INVALID_REQUEST")
        key = request.get("request_id")
        if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{8,128}", key):
            fail("INVALID_REQUEST_ID")
        kind = request.get("kind")
        if not isinstance(kind, str):
            fail("UNSUPPORTED_JOB")
        payload = validate_payload(kind, request.get("payload", {}))
        priority = int_field(request.get("priority", 5), 0, 9)
        max_attempts = int_field(request.get("max_attempts", 3), 1, 5)
        due = request.get("due_at")
        if due is not None and type(due) is not int:
            fail("INVALID_DUE_AT")
        encoded = compact(payload)
        digest = hashlib.sha256(compact([kind, payload, priority, max_attempts, due]).encode()).hexdigest()
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            prior = db.execute("SELECT * FROM queue WHERE request_key=?", (key,)).fetchone()
            if prior:
                if prior["request_digest"] != digest:
                    fail("IDEMPOTENCY_CONFLICT")
                return self.public(prior, True)
            now = self.now()
            if due is not None and not now - 60 <= due <= now + 366 * 86400:
                fail("INVALID_DUE_AT")
            pending = db.execute("SELECT count(*) FROM queue WHERE status IN ('queued','running')").fetchone()[0]
            total = db.execute("SELECT count(*) FROM queue").fetchone()[0]
            if pending >= MAX_PENDING or total >= MAX_STORED:
                fail("QUEUE_LIMIT")
            job_id = str(uuid.uuid4())
            db.execute("""INSERT INTO queue
              (id,request_key,request_digest,kind,payload,priority,available_at,created_at,status,max_attempts)
              VALUES (?,?,?,?,?,?,?,?,'queued',?)""",
                       (job_id, key, digest, kind, encoded, priority, due if due is not None else now, now, max_attempts))
            return self.public(db.execute("SELECT * FROM queue WHERE id=?", (job_id,)).fetchone(), True)

    def pause(self, value: bool) -> dict:
        with self.connect() as db:
            db.execute("UPDATE daemon_settings SET value=? WHERE key='paused'", ("1" if value else "0",))
        return {"paused": value}

    def status(self) -> dict:
        with self.connect() as db:
            counts = {key: 0 for key in ("queued", "running", "done", "failed")}
            counts.update({r[0]: r[1] for r in db.execute("SELECT status,count(*) FROM queue GROUP BY status")})
            return {
                "paused": db.execute("SELECT value FROM daemon_settings WHERE key='paused'").fetchone()[0] == "1",
                "counts": counts, "storage": "sqlite-wal",
                "supported_jobs": sorted(KINDS), "pending_limit": MAX_PENDING,
                "stored_limit": MAX_STORED,
            }

    def list(self, limit=20) -> list:
        limit = int_field(limit, 1, 50)
        with self.connect() as db:
            rows = db.execute("SELECT * FROM queue ORDER BY created_at DESC,rowid DESC LIMIT ?", (limit,))
            return [self.public(row) for row in rows]  # no bulk payload disclosure

    def get(self, job_id) -> dict:
        try:
            if str(uuid.UUID(job_id)) != job_id:
                fail("INVALID_JOB_ID")
        except (ValueError, TypeError, AttributeError):
            fail("INVALID_JOB_ID")
        with self.connect() as db:
            row = db.execute("SELECT * FROM queue WHERE id=?", (job_id,)).fetchone()
            if row is None:
                fail("UNKNOWN_JOB")
            return self.public(row, True)

    def claim(self, concurrency: int, lease_seconds: int = 30) -> dict | None:
        int_field(concurrency, 1, 4)
        int_field(lease_seconds, 1, 300)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            now = self.now()
            # A crashed worker's final-attempt lease ends failed, not requeued.
            db.execute("""UPDATE queue SET status='failed',finished_at=?,error_code='LEASE_EXPIRED',
              lease_token=NULL,lease_until=NULL WHERE status='running' AND lease_until<=? AND attempts>=max_attempts""", (now, now))
            db.execute("""UPDATE queue SET status='queued',available_at=?+min(300,5*(1 << min(attempts,6))),
              error_code='LEASE_EXPIRED',lease_token=NULL,lease_until=NULL
              WHERE status='running' AND lease_until<=? AND attempts<max_attempts""", (now, now))
            if db.execute("SELECT value FROM daemon_settings WHERE key='paused'").fetchone()[0] == "1":
                return None
            if db.execute("SELECT count(*) FROM queue WHERE status='running'").fetchone()[0] >= concurrency:
                return None
            row = db.execute("""SELECT * FROM queue WHERE status='queued' AND available_at<=?
                              ORDER BY priority DESC,available_at ASC,created_at ASC,rowid ASC LIMIT 1""", (now,)).fetchone()
            if row is None:
                return None
            token = str(uuid.uuid4())
            db.execute("""UPDATE queue SET status='running',attempts=attempts+1,lease_token=?,lease_until=?,error_code=NULL
              WHERE id=? AND status='queued'""", (token, now + lease_seconds, row["id"]))
            claimed = dict(row)
            claimed["lease_token"] = token
            return claimed

    def finish(self, job, result=None, error=False) -> bool:
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            now = self.now()
            # Explicitly fence stale completions even before another process has
            # reclaimed the expired lease.
            row = db.execute("""SELECT attempts,max_attempts FROM queue WHERE id=? AND status='running'
              AND lease_token=? AND lease_until>?""", (job["id"], job["lease_token"], now)).fetchone()
            if row is None:
                return False
            if not error:
                encoded = compact(result)
                if len(encoded.encode()) > 24 * 1024:
                    error = True
                else:
                    db.execute("""UPDATE queue SET status='done',finished_at=?,result=?,lease_token=NULL,
                      lease_until=NULL,error_code=NULL WHERE id=?""", (now, encoded, job["id"]))
                    return True
            if row["attempts"] < row["max_attempts"]:
                db.execute("""UPDATE queue SET status='queued',available_at=?,error_code='JOB_FAILED',
                  lease_token=NULL,lease_until=NULL WHERE id=?""",
                           (now + min(300, 5 * (2 ** row["attempts"])), job["id"]))
            else:
                db.execute("""UPDATE queue SET status='failed',finished_at=?,error_code='JOB_FAILED',
                  lease_token=NULL,lease_until=NULL WHERE id=?""", (now, job["id"]))
            return True


class ClosedConnection:
    """The sqlite3 context manager commits but doesn't close; this wrapper does."""
    def __init__(self, db):
        self.db = db

    def __enter__(self):
        return self.db

    def __exit__(self, kind, value, tb):
        try:
            if self.db.in_transaction:
                self.db.rollback() if kind else self.db.commit()
        finally:
            self.db.close()


def execute_job(job: dict, state_dir: Path) -> dict:
    """Only these audited, bounded, side-effect-free handlers can execute."""
    kind = job["kind"]
    payload = validate_payload(kind, json.loads(job["payload"]))
    if kind == "reminder":
        # Stored for the authorized local operator. Not a claim of sending a notification.
        return {"type": "reminder", "message": payload["text"], "delivery": "local_queue"}
    if kind == "hash_text":
        content = payload["text"].encode("utf-8")
        return {"type": "sha256", "sha256": hashlib.sha256(content).hexdigest(), "bytes": len(content)}
    if kind == "system_snapshot":
        disk = os.statvfs(state_dir)
        return {"type": "system_snapshot", "observed_at": time.time(),
                "cpu_count": os.cpu_count(), "load_1m": os.getloadavg()[0],
                "state_filesystem_free_bytes": disk.f_bavail * disk.f_frsize}
    fail("UNSUPPORTED_JOB")


class Scheduler:
    def __init__(self, queue: Queue, state_dir: Path, concurrency=2, interval=0.25, handler=execute_job):
        int_field(concurrency, 1, 4)
        self.queue = queue
        self.state_dir = state_dir
        self.concurrency = concurrency
        self.interval = interval
        self.handler = handler
        self.stop_event = threading.Event()
        self.thread = threading.Thread(target=self.loop, name="autonomous-scheduler")
        self.last_error = None

    def start(self):
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        self.thread.join()

    def loop(self):
        active: dict[concurrent.futures.Future, dict] = {}
        with concurrent.futures.ThreadPoolExecutor(max_workers=self.concurrency) as pool:
            while not self.stop_event.is_set() or active:
                try:
                    for future in list(active):
                        if not future.done():
                            continue
                        job = active[future]
                        try:
                            result = future.result()
                        except Exception:
                            self.queue.finish(job, error=True)
                        else:
                            self.queue.finish(job, result=result)
                        active.pop(future)
                    while not self.stop_event.is_set() and len(active) < self.concurrency:
                        job = self.queue.claim(self.concurrency)
                        if job is None:
                            break
                        active[pool.submit(self.handler, job, self.state_dir)] = job
                    self.last_error = None
                except (sqlite3.Error, OSError):
                    # Retry local I/O rather than losing all pending tasks.
                    self.last_error = "QUEUE_IO_FAILED"
                    if self.stop_event.is_set():
                        # Results that could not be committed retain their leases
                        # and are recovered after the next startup.
                        break
                if self.stop_event.is_set():
                    if active:
                        time.sleep(self.interval)
                else:
                    self.stop_event.wait(self.interval)


class Control(socketserver.UnixStreamServer):
    request_queue_size = 8

    def __init__(self, socket_path, queue, scheduler):
        self.queue = queue
        self.scheduler = scheduler
        super().__init__(str(socket_path), Handler)

    def dispatch(self, req):
        if not isinstance(req, dict):
            fail("INVALID_REQUEST")
        action = req.get("action")
        if action == "enqueue":
            return self.queue.enqueue(req)
        if action == "status" and set(req) == {"action"}:
            return {**self.queue.status(), "scheduler_running": self.scheduler.thread.is_alive(),
                    "scheduler_error": self.scheduler.last_error, "concurrency_limit": self.scheduler.concurrency}
        if action in ("stop", "resume") and set(req) == {"action"}:
            # Stop means durable pause of new starts; current bounded jobs can finish.
            return self.queue.pause(action == "stop")
        if action == "list" and not set(req) - {"action", "limit"}:
            return self.queue.list(req.get("limit", 20))
        if action == "get" and set(req) == {"action", "id"}:
            return self.queue.get(req["id"])
        fail("INVALID_REQUEST")


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(1.0)
        try:
            # Linux kernel authenticates peer credentials; no bearer secret in
            # the command line, logs, database, or an exposed TCP port.
            _, uid, _ = struct.unpack("3i", self.request.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
            if uid not in {0, os.getuid()}:
                fail("UNAUTHORIZED_PEER")
            data = self.rfile.readline(MAX_REQUEST + 1)
            if not data or len(data) > MAX_REQUEST or not data.endswith(b"\n"):
                fail("REQUEST_TOO_LARGE")
            req = json.loads(data)
            response = {"ok": True, "result": self.server.dispatch(req)}
        except RequestError as exc:
            response = {"ok": False, "error": str(exc)}
        except (UnicodeError, ValueError, RecursionError, TypeError):
            response = {"ok": False, "error": "INVALID_REQUEST"}
        except (OSError, sqlite3.Error):
            response = {"ok": False, "error": "QUEUE_IO_FAILED"}
        try:
            encoded = (compact(response) + "\n").encode()
            if len(encoded) > MAX_REPLY:
                encoded = b'{"ok":false,"error":"RESPONSE_TOO_LARGE"}\n'
            self.wfile.write(encoded)
        except (OSError, BrokenPipeError):
            pass


def serve(state_dir: Path, socket_path: Path, concurrency: int):
    if os.getuid() == 0:
        raise RuntimeError("REFUSE_ROOT_SERVICE")
    own_private_dir(state_dir)
    own_private_dir(socket_path.parent)
    lock = os.open(socket_path.parent / "daemon.lock", os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    try:
        # Even simultaneous local invocations cannot bind/remove another daemon's socket.
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            old = socket_path.lstat()
        except FileNotFoundError:
            pass
        else:
            if old.st_uid != os.getuid() or not stat.S_ISSOCK(old.st_mode):
                raise RuntimeError("UNSAFE_SOCKET_PATH")
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as probe:
                try:
                    probe.settimeout(0.25)
                    probe.connect(str(socket_path))
                except OSError as exc:
                    if exc.errno not in (errno.ENOENT, errno.ECONNREFUSED):
                        raise
                else:
                    raise RuntimeError("DAEMON_ALREADY_RUNNING")
            socket_path.unlink()
        queue = Queue(state_dir / "tasks.db")
        scheduler = Scheduler(queue, state_dir, concurrency)
        server = Control(socket_path, queue, scheduler)
        os.chmod(socket_path, 0o600)
        stop = threading.Event()
        for sig in (signal.SIGINT, signal.SIGTERM):
            signal.signal(sig, lambda *_: stop.set())
        server.timeout = 0.25
        scheduler.start()
        LOG.info("started; local IPC only; concurrency=%s", concurrency)
        try:
            while not stop.is_set():
                server.handle_request()
                if not scheduler.thread.is_alive():
                    raise RuntimeError("SCHEDULER_STOPPED")
        finally:
            server.server_close()
            scheduler.stop()
            try:
                socket_path.unlink()
            except FileNotFoundError:
                pass
            LOG.info("stopped")
    finally:
        os.close(lock)


def call(socket_path: str, request: dict) -> dict:
    data = (compact(request) + "\n").encode()
    if len(data) > MAX_REQUEST:
        fail("REQUEST_TOO_LARGE")
    socket_stat = Path(socket_path).lstat()
    if not stat.S_ISSOCK(socket_stat.st_mode) or socket_stat.st_mode & 0o077:
        fail("UNSAFE_SOCKET_PATH")
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
        sock.settimeout(10)
        sock.connect(socket_path)
        _, peer_uid, _ = struct.unpack("3i", sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
        if peer_uid != socket_stat.st_uid or (os.getuid() != 0 and peer_uid != os.getuid()):
            fail("UNAUTHORIZED_PEER")
        sock.sendall(data)
        with sock.makefile("rb") as file:
            reply = file.readline(MAX_REPLY + 1)
    if not reply or len(reply) > MAX_REPLY or not reply.endswith(b"\n"):
        fail("INVALID_RESPONSE")
    result = json.loads(reply)
    if not isinstance(result, dict) or type(result.get("ok")) is not bool:
        fail("INVALID_RESPONSE")
    return result


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description="Bastilla autonomous daemon (local authenticated IPC)")
    parser.add_argument("--socket", default=SOCKET_PATH)
    sub = parser.add_subparsers(dest="action", required=True)
    start = sub.add_parser("serve")
    start.add_argument("--state-dir", default=STATE_DIR)
    start.add_argument("--concurrency", type=int, choices=range(1, 5), default=2)
    sub.add_parser("status")
    sub.add_parser("stop", help="durably pause new jobs; service remains running")
    sub.add_parser("resume")
    ls = sub.add_parser("list")
    ls.add_argument("--limit", type=int, default=20)
    get = sub.add_parser("get")
    get.add_argument("id")
    enqueue = sub.add_parser("enqueue")
    enqueue.add_argument("kind", choices=sorted(KINDS))
    enqueue.add_argument("--text")
    enqueue.add_argument("--request-id", required=True, help="Reuse a caller-generated key for safe retries")
    enqueue.add_argument("--priority", type=int, default=5)
    enqueue.add_argument("--max-attempts", type=int, default=3)
    enqueue.add_argument("--due-at", type=int, help="Unix UTC seconds")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        if args.action == "serve":
            serve(Path(args.state_dir).resolve(), Path(args.socket).absolute(), args.concurrency)
            return 0
        request = {"action": args.action}
        if args.action == "list":
            request["limit"] = args.limit
        elif args.action == "get":
            request["id"] = args.id
        elif args.action == "enqueue":
            request.update(kind=args.kind, payload={} if args.text is None else {"text": args.text},
                           request_id=args.request_id, priority=args.priority, max_attempts=args.max_attempts,
                           due_at=args.due_at)
        response = call(args.socket, request)
        print(compact(response))
        return 0 if response["ok"] else 1
    except (OSError, RuntimeError, RequestError, sqlite3.Error, ValueError):
        # No exception details or paths in CLI/service logs.
        print(compact({"ok": False, "error": "DAEMON_UNAVAILABLE"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
