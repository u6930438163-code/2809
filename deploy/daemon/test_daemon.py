"""Standard-library tests, including actual Unix-socket CLI/service processes."""
import concurrent.futures
import importlib.util
import errno
import io
import struct
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest

SCRIPT = Path(__file__).with_name("bastilla-autonomous.py")
spec = importlib.util.spec_from_file_location("autonomous_daemon", SCRIPT)
daemon = importlib.util.module_from_spec(spec)
assert spec.loader
spec.loader.exec_module(daemon)


class DurableQueueTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name)
        self.clock_value = 10_000.0
        self.queue = daemon.Queue(self.path / "jobs.db", self.clock)

    def tearDown(self):
        self.temp.cleanup()

    def clock(self):
        return self.clock_value

    def request(self, key, *, priority=5, due_at=None, max_attempts=3, text="remember this"):
        return dict(action="enqueue", request_id=key, kind="reminder", payload={"text": text},
                    priority=priority, due_at=due_at, max_attempts=max_attempts)

    def test_scoped_storage_permissions_pause_resume_and_idempotency(self):
        r = self.request("unique-key-001")
        first = self.queue.enqueue(r)
        self.assertEqual(self.queue.enqueue(r)["id"], first["id"])
        with self.assertRaisesRegex(daemon.RequestError, "IDEMPOTENCY_CONFLICT"):
            self.queue.enqueue({**r, "priority": 9})
        self.assertEqual((self.path / "jobs.db").stat().st_mode & 0o777, 0o600)
        self.queue.pause(True)
        self.queue = daemon.Queue(self.path / "jobs.db", self.clock)
        self.assertTrue(self.queue.status()["paused"])
        self.assertIsNone(self.queue.claim(1))
        self.queue.pause(False)
        job = self.queue.claim(1)
        self.assertEqual(job["id"], first["id"])
        self.assertTrue(self.queue.finish(job, daemon.execute_job(job, self.path)))
        self.assertEqual(self.queue.get(first["id"])["result"]["delivery"], "local_queue")
        self.assertNotIn("payload", self.queue.list()[0])
        self.assertEqual(self.queue.status()["counts"]["done"], 1)
        self.assertIsNone(self.queue.claim(1))

    def test_priority_and_concurrent_claim_limits(self):
        low = self.queue.enqueue(self.request("low-priority", priority=1))
        high = self.queue.enqueue(self.request("high-priority", priority=9))
        # Future jobs cannot acquire a lease before they are due.
        later = self.queue.enqueue(self.request("future-job", priority=9, due_at=10100))
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            jobs = list(pool.map(lambda _: self.queue.claim(2), range(8)))
        # Every claim uses a separate concurrent SQLite connection; at most 2 leases.
        actual = [job for job in jobs if job is not None]
        self.assertEqual(len(actual), 2)
        self.assertEqual({job["id"] for job in actual}, {low["id"], high["id"]})
        for job in actual:
            self.queue.finish(job, {"ok": True})
        self.assertIsNone(self.queue.claim(2))
        self.clock_value = 10100
        self.assertEqual(self.queue.claim(2)["id"], later["id"])

        # Test ordering without concurrency-dependent future scheduling.
        a = self.queue.enqueue(self.request("high-first", priority=8))
        b = self.queue.enqueue(self.request("low-second", priority=0))
        job = self.queue.claim(2)
        self.assertEqual(job["id"], a["id"])
        self.queue.finish(job, {"ok": True})
        self.assertEqual(self.queue.claim(2)["id"], b["id"])

    def test_lease_fencing_recovery_backoff_and_terminal_failure(self):
        submitted = self.queue.enqueue(self.request("retry-recovery", max_attempts=2))
        old = self.queue.claim(1, lease_seconds=1)
        self.clock_value += 2
        # A stale worker doesn't mark expired tasks complete.
        self.assertFalse(self.queue.finish(old, {"incorrect": True}))
        self.queue = daemon.Queue(self.path / "jobs.db", self.clock)
        self.assertIsNone(self.queue.claim(1))
        self.assertEqual(self.queue.get(submitted["id"])["error_code"], "LEASE_EXPIRED")
        self.clock_value += 10
        new = self.queue.claim(1, lease_seconds=1)
        self.assertEqual(new["id"], old["id"])
        self.assertNotEqual(new["lease_token"], old["lease_token"])
        self.assertFalse(self.queue.finish(old, {"incorrect": True}))
        self.clock_value += 2
        self.assertIsNone(self.queue.claim(1))
        terminal = self.queue.get(submitted["id"])
        self.assertEqual(terminal["status"], "failed")
        self.assertEqual(terminal["attempts"], 2)

    def test_job_failure_retries_then_terminal_failure(self):
        submitted = self.queue.enqueue(self.request("job-failure", max_attempts=2))
        old = self.queue.claim(1)
        self.assertTrue(self.queue.finish(old, error=True))
        self.assertEqual(self.queue.get(submitted["id"])["status"], "queued")
        self.assertIsNone(self.queue.claim(1))
        self.clock_value += 10
        job = self.queue.claim(1)
        self.assertTrue(self.queue.finish(job, error=True))
        self.assertEqual(self.queue.get(submitted["id"])["status"], "failed")

    def test_real_background_scheduler_runs_bounded_jobs(self):
        job = self.queue.enqueue(self.request("scheduler-job"))
        self.queue.pause(True)
        scheduler = daemon.Scheduler(self.queue, self.path, concurrency=2, interval=0.01)
        scheduler.start()
        try:
            self.assertTrue(scheduler.thread.is_alive())
            time.sleep(0.05)
            self.assertEqual(self.queue.get(job["id"])["status"], "queued")
            self.queue.pause(False)
            for _ in range(100):
                if self.queue.get(job["id"])["status"] == "done":
                    break
                time.sleep(0.01)
            self.assertEqual(self.queue.get(job["id"])["result"]["message"], "remember this")
            self.assertIsNone(scheduler.last_error)
        finally:
            scheduler.stop()
        self.assertFalse(scheduler.thread.is_alive())

    def test_validation_bounds_and_no_shell(self):
        with self.assertRaisesRegex(daemon.RequestError, "UNSUPPORTED_JOB"):
            self.queue.enqueue({"request_id": "dangerous-request", "kind": "shell", "payload": {"command": "ls"}})
        with self.assertRaisesRegex(daemon.RequestError, "INVALID_PAYLOAD"):
            self.queue.enqueue(self.request("oversized-request", text="a"*4097))
        with self.assertRaisesRegex(daemon.RequestError, "CREDENTIAL_PATTERN"):
            self.queue.enqueue(self.request("credential-001", text="FAKE_API_KEY=placeholder-token0123456789"))
        with self.assertRaisesRegex(daemon.RequestError, "INVALID_INTEGER"):
            self.queue.enqueue(self.request("wrong-priority", priority=42))
        with self.assertRaisesRegex(daemon.RequestError, "INVALID_DUE_AT"):
            self.queue.enqueue(self.request("old-due-001", due_at=10))
        marker = self.path / "never-created"
        task = self.queue.enqueue(self.request("literal-input", text="touch " + str(marker)))
        job = self.queue.claim(1)
        result = daemon.execute_job(job, self.path)
        self.assertEqual(result["message"], "touch " + str(marker))
        self.assertFalse(marker.exists())
        self.queue.finish(job, result)
        self.assertEqual(self.queue.get(task["id"])["status"], "done")
        hash_job = self.queue.enqueue({"request_id": "sha256-check", "kind": "hash_text", "payload": {"text": "abc"}})
        leased = self.queue.claim(1)
        result = daemon.execute_job(leased, self.path)
        self.assertEqual(result["sha256"], "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        self.queue.finish(leased, result)
        self.assertEqual(self.queue.get(hash_job["id"])["status"], "done")


class PeerAuthenticationTests(unittest.TestCase):
    def test_peer_uid_is_checked_before_dispatch(self):
        class FakeRequest:
            def __init__(self, uid):
                self.uid = uid
            def settimeout(self, value):
                pass
            def getsockopt(self, *args):
                return struct.pack("3i", 1, self.uid, 1)

        class FakeServer:
            def __init__(self):
                self.calls = []
            def dispatch(self, request):
                self.calls.append(request)
                return {"test": True}

        def invoke(uid, raw):
            handler = daemon.Handler.__new__(daemon.Handler)
            handler.request = FakeRequest(uid)
            handler.server = FakeServer()
            handler.rfile = io.BytesIO(raw)
            handler.wfile = io.BytesIO()
            handler.handle()
            return json.loads(handler.wfile.getvalue()), handler.server.calls

        rejected, calls = invoke(os.getuid() + 1, b'{"action":"status"}\n')
        self.assertEqual(rejected, {"ok": False, "error": "UNAUTHORIZED_PEER"})
        self.assertEqual(calls, [])
        accepted, calls = invoke(os.getuid(), b'{"action":"status"}\n')
        self.assertEqual(accepted, {"ok": True, "result": {"test": True}})
        self.assertEqual(calls, [{"action": "status"}])
        oversized, calls = invoke(os.getuid(), b"x" * (daemon.MAX_REQUEST + 1) + b"\n")
        self.assertEqual(oversized, {"ok": False, "error": "REQUEST_TOO_LARGE"})
        self.assertEqual(calls, [])


@unittest.skipIf(os.geteuid() == 0, "daemon refuses root, run test as an unprivileged user")
class UnixServiceTests(unittest.TestCase):
    def test_real_cli_socket_restart_pause_and_scheduler_completion(self):
        # Run on Debian/CI with AF_UNIX enabled. The dot's restricted sandbox
        # can explicitly forbid local sockets; report a skip rather than fake a pass.
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM):
                pass
        except PermissionError as exc:
            if exc.errno in {errno.EPERM, errno.EACCES}:
                self.skipTest("local AF_UNIX creation blocked by host policy")
            raise
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            run = path / "run"
            run.mkdir(mode=0o700)
            sock_path = run / "control.sock"
            state = path / "state"
            base = [sys.executable, str(SCRIPT), "--socket", str(sock_path)]
            proc = None

            def cli(*args):
                result = subprocess.run([*base, *args], capture_output=True, check=True, text=True, timeout=10)
                decoded = json.loads(result.stdout)
                self.assertTrue(decoded["ok"])
                return decoded["result"]

            def start():
                p = subprocess.Popen([*base, "serve", "--state-dir", str(state), "--concurrency", "2"],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                for _ in range(60):
                    if p.poll() is not None:
                        self.fail("service exited before startup")
                    if sock_path.exists():
                        try:
                            if cli("status")["scheduler_running"]:
                                return p
                        except (subprocess.CalledProcessError, FileNotFoundError):
                            pass
                    time.sleep(0.05)
                p.terminate()
                p.wait(timeout=10)
                self.fail("service did not start")

            try:
                proc = start()
                self.assertEqual(sock_path.stat().st_mode & 0o777, 0o600)
                self.assertEqual(cli("status")["concurrency_limit"], 2)
                self.assertTrue(cli("stop")["paused"])
                saved = cli("enqueue", "reminder", "--text", "offline reminder", "--request-id", "ipc-reminder-001")
                self.assertEqual(cli("get", saved["id"])["status"], "queued")
                with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
                    conn.connect(str(sock_path))
                    conn.sendall(b"x" * (daemon.MAX_REQUEST + 1) + b"\n")
                    result = json.loads(conn.makefile("rb").readline())
                    self.assertFalse(result["ok"])
                    self.assertEqual(result["error"], "REQUEST_TOO_LARGE")
                proc.terminate()
                self.assertEqual(proc.wait(timeout=10), 0)
                proc = start()
                self.assertTrue(cli("status")["paused"])
                self.assertEqual(cli("get", saved["id"])["status"], "queued")
                self.assertFalse(cli("resume")["paused"])
                for _ in range(40):
                    done = cli("get", saved["id"])
                    if done["status"] == "done":
                        break
                    time.sleep(0.05)
                self.assertEqual(done["status"], "done")
                self.assertEqual(done["result"]["message"], "offline reminder")
                self.assertEqual(cli("status")["counts"]["done"], 1)
                self.assertEqual(cli("enqueue", "reminder", "--text", "offline reminder", "--request-id", "ipc-reminder-001")["id"], saved["id"])
                measurement = cli("enqueue", "system_snapshot", "--request-id", "ipc-snapshot-001")
                for _ in range(40):
                    snapshot = cli("get", measurement["id"])
                    if snapshot["status"] == "done":
                        break
                    time.sleep(0.05)
                self.assertEqual(snapshot["status"], "done")
                self.assertGreater(snapshot["result"]["state_filesystem_free_bytes"], 0)
                self.assertEqual(snapshot["result"]["type"], "system_snapshot")
            finally:
                if proc is not None and proc.poll() is None:
                    proc.terminate()
                    proc.wait(timeout=10)


if __name__ == "__main__":
    unittest.main()
