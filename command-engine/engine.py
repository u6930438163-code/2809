#!/usr/bin/python3
"""Local Debian administration broker. Python stdlib only. No shell/eval.

The broker accepts bounded Unix-socket requests using kernel SO_PEERCRED.
Read-only queries are policy-scoped; each mutation requires a root-created,
exact, one-use approval. Root retains unrestricted normal Linux administration.
"""
from __future__ import annotations

import argparse
import dataclasses
import datetime as dt
import fcntl
import hashlib
import json
import os
import pathlib
import pwd
import re
import selectors
import shutil
import signal
import socket
import stat
import struct
import subprocess
import sys
import time
import uuid
from typing import Any, Callable

POLICY = pathlib.Path('/etc/bastilla/command-policy.json')
APPROVALS = pathlib.Path('/var/lib/bastilla-command/approvals')
AUDIT = pathlib.Path('/var/log/bastilla-command/audit.jsonl')
SOCKET = '/run/bastilla-command.sock'
MAX_REQUEST = 4096
MAX_RESPONSE = 32768
MAX_CAPTURE = 4096
ID = re.compile(r'^[a-f0-9]{32}$')
PKG = re.compile(r'^[a-z0-9][a-z0-9+.-]{0,80}(?::[a-z0-9-]{1,24})?$')
MUTATION_PKG = re.compile(r'^[a-z0-9][a-z0-9-]{0,80}$')
UNIT = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.@:-]{0,120}\.service$')
USER = re.compile(r'^[a-z_][a-z0-9_-]{0,30}$')
PROTECTED_UNIT = re.compile(r'^(?:bastilla-command.*|ssh(?:d)?|systemd-.*|network.*|dbus.*|polkit|sudo|firewalld|iptables|nftables|docker|containerd|udev)\.service$', re.I)
PROTECTED_PKG = re.compile(r'^(?:sudo|apt|dpkg|base-files|base-passwd|bash|libc6(?:-.*)?|systemd(?:-.*)?|linux-image(?:-.*)?|linux-headers(?:-.*)?|openssh(?:-.*)?|network-manager|ca-certificates|python3(?:\..*)?)$')
ACTIONS = {
    'host.status': (None, False),
    'package.status': ('package', False),
    'package.install': ('package', True),
    'package.upgrade': ('package', True),
    'package.index_update': (None, True),
    'service.status': ('unit', False),
    'service.start': ('unit', True),
    'service.stop': ('unit', True),
    'service.restart': ('unit', True),
    'service.reload': ('unit', True),
    'service.enable': ('unit', True),
    'service.disable': ('unit', True),
}
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8',
       'DEBIAN_FRONTEND': 'noninteractive', 'SYSTEMD_PAGER': '', 'SYSTEMD_COLORS': '0'}


class Denied(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def canonical(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def utc() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec='milliseconds')


def checked_string(value: Any, matcher: re.Pattern[str], code: str) -> str:
    if not isinstance(value, str) or not matcher.fullmatch(value):
        raise Denied(code)
    return value


def parse_json(raw: bytes) -> Any:
    def unique_pairs(pairs):
        result = {}
        for k, v in pairs:
            if k in result:
                raise Denied('DUPLICATE_JSON_KEY')
            result[k] = v
        return result
    try:
        return json.loads(raw.decode('utf-8'), object_pairs_hook=unique_pairs,
                          parse_constant=lambda _: (_ for _ in ()).throw(Denied('INVALID_JSON')))
    except (ValueError, UnicodeError, RecursionError):
        raise Denied('INVALID_JSON') from None


@dataclasses.dataclass(frozen=True)
class Request:
    request_id: str
    action: str
    args: dict[str, str]
    dry_run: bool

    @classmethod
    def parse(cls, raw: Any) -> Request:
        if not isinstance(raw, dict) or set(raw) != {'request_id', 'action', 'args', 'dry_run'}:
            raise Denied('INVALID_REQUEST_SCHEMA')
        rid = checked_string(raw['request_id'], ID, 'INVALID_REQUEST_ID')
        action = raw['action']
        if not isinstance(action, str) or action not in ACTIONS:
            raise Denied('UNKNOWN_ACTION')
        dry_run = raw['dry_run']
        if not isinstance(dry_run, bool) or not isinstance(raw['args'], dict):
            raise Denied('INVALID_REQUEST_SCHEMA')
        param, mutation = ACTIONS[action]
        if set(raw['args']) != ({param} if param else set()):
            raise Denied('INVALID_ARGUMENTS')
        args: dict[str, str] = {}
        if param == 'package':
            package = checked_string(raw['args']['package'], MUTATION_PKG if mutation else PKG, 'INVALID_PACKAGE')
            if mutation and PROTECTED_PKG.fullmatch(package):
                raise Denied('PROTECTED_PACKAGE')
            args[param] = package
        elif param == 'unit':
            unit = checked_string(raw['args']['unit'], UNIT, 'INVALID_SERVICE')
            if mutation and (PROTECTED_UNIT.fullmatch(unit) or '@' in unit):
                raise Denied('PROTECTED_SERVICE')
            args[param] = unit
        return cls(rid, action, args, dry_run)

    @property
    def mutation(self) -> bool:
        return ACTIONS[self.action][1]

    def authorization_payload(self, uid: int) -> dict:
        return {'request_id': self.request_id, 'uid': uid, 'action': self.action, 'args': self.args}


@dataclasses.dataclass(frozen=True)
class Policy:
    allowed_uids: frozenset[int] = frozenset()
    install_packages: frozenset[str] = frozenset()
    upgrade_packages: frozenset[str] = frozenset()
    manage_services: frozenset[str] = frozenset()
    allow_index_update: bool = False

    @classmethod
    def parse(cls, raw: Any) -> Policy:
        keys = {'version', 'allowed_users', 'install_packages', 'upgrade_packages', 'manage_services', 'allow_index_update'}
        if not isinstance(raw, dict) or set(raw) != keys or type(raw.get('version')) is not int or raw['version'] != 1:
            raise Denied('INVALID_POLICY')
        if type(raw['allow_index_update']) is not bool:
            raise Denied('INVALID_POLICY')
        def names(key: str, matcher: re.Pattern[str]) -> frozenset[str]:
            values = raw[key]
            if not isinstance(values, list) or len(values) > 256:
                raise Denied('INVALID_POLICY')
            return frozenset(checked_string(v, matcher, 'INVALID_POLICY') for v in values)
        try:
            uids = frozenset(pwd.getpwnam(name).pw_uid for name in names('allowed_users', USER))
        except KeyError:
            raise Denied('POLICY_USER_NOT_FOUND') from None
        if 0 in uids:
            raise Denied('INVALID_POLICY')
        return cls(uids, names('install_packages', MUTATION_PKG), names('upgrade_packages', MUTATION_PKG),
                   names('manage_services', UNIT), raw['allow_index_update'])

    def check(self, request: Request, uid: int) -> None:
        if uid != 0 and uid not in self.allowed_uids:
            raise Denied('PEER_NOT_AUTHORIZED')
        if not request.mutation:
            return
        if request.action == 'package.install' and request.args['package'] not in self.install_packages:
            raise Denied('PACKAGE_NOT_ALLOWED')
        if request.action == 'package.upgrade' and request.args['package'] not in self.upgrade_packages:
            raise Denied('PACKAGE_NOT_ALLOWED')
        if request.action == 'package.index_update' and not self.allow_index_update:
            raise Denied('INDEX_UPDATE_NOT_ALLOWED')
        if request.action.startswith('service.') and request.args['unit'] not in self.manage_services:
            raise Denied('SERVICE_NOT_ALLOWED')


def assert_private_dir(path: pathlib.Path, owner: int = 0) -> None:
    st = path.lstat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != owner or st.st_mode & 0o077:
        raise Denied('UNSAFE_PRIVATE_DIRECTORY')


def read_secure(path: pathlib.Path, owner: int = 0, max_size: int = 65536) -> bytes:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        st = os.fstat(stream.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_uid != owner or st.st_mode & 0o022 or st.st_size > max_size:
            raise Denied('UNSAFE_CONTROL_FILE')
        raw = stream.read(max_size + 1)
    if len(raw) > max_size:
        raise Denied('CONTROL_FILE_TOO_LARGE')
    return raw


def load_policy(path: pathlib.Path = POLICY) -> Policy:
    return Policy.parse(parse_json(read_secure(path)))


class ApprovalStore:
    """Approvals are created physically by a host owner on root-only CLI.
    No request can create/refresh approval and no grant is a generic bearer key.
    """
    def __init__(self, directory: pathlib.Path, owner: int = 0):
        assert_private_dir(directory, owner)
        self.directory, self.owner = directory, owner

    def create(self, request: Request, uid: int, ttl: int) -> None:
        if request.dry_run or not request.mutation or type(uid) is not int or uid < 0 or not 1 <= ttl <= 900:
            raise Denied('INVALID_APPROVAL')
        path = self.directory / request.request_id
        if (self.directory / ('.consumed-' + request.request_id)).exists():
            raise Denied('APPROVAL_ID_ALREADY_CONSUMED')
        body = canonical({'request': request.authorization_payload(uid), 'expires': int(time.time()) + ttl})
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        except FileExistsError:
            raise Denied('APPROVAL_ID_ALREADY_EXISTS') from None
        with os.fdopen(fd, 'wb') as stream:
            stream.write(body)
            stream.flush()
            os.fsync(stream.fileno())

    def consume(self, request: Request, uid: int) -> None:
        path = self.directory / request.request_id
        # Wrong action/peer must not burn a grant that belongs to somebody else.
        try:
            initial = parse_json(read_secure(path, self.owner, 4096))
        except FileNotFoundError:
            raise Denied('OWNER_APPROVAL_REQUIRED') from None
        if not isinstance(initial, dict) or set(initial) != {'request', 'expires'} or initial['request'] != request.authorization_payload(uid):
            raise Denied('APPROVAL_MISMATCH')
        try:
            # Rename atomically to a random private path **before** checking it;
            # even a simultaneous request cannot consume the same grant twice.
            used = self.directory / ('.used-' + request.request_id + '-' + uuid.uuid4().hex)
            os.rename(path, used)
        except FileNotFoundError:
            raise Denied('OWNER_APPROVAL_REQUIRED') from None
        try:
            body = parse_json(read_secure(used, self.owner, 4096))
            if not isinstance(body, dict) or set(body) != {'request', 'expires'} or body['request'] != request.authorization_payload(uid):
                raise Denied('APPROVAL_MISMATCH')
            if type(body['expires']) is not int or body['expires'] < int(time.time()):
                raise Denied('APPROVAL_EXPIRED')
            # Keep a root-only durable tombstone; explicitly repeating the same
            # approval ID cannot execute the operation again even after restart.
            try:
                os.link(used, self.directory / ('.consumed-' + request.request_id), follow_symlinks=False)
            except FileExistsError:
                raise Denied('APPROVAL_ID_ALREADY_CONSUMED') from None
        finally:
            used.unlink(missing_ok=True)


class AuditLog:
    def __init__(self, path: pathlib.Path, owner: int = 0):
        assert_private_dir(path.parent, owner)
        self.path, self.owner = path, owner

    def append(self, event: dict) -> str:
        fd = os.open(self.path, os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
        with os.fdopen(fd, 'r+b', buffering=0) as stream:
            st = os.fstat(stream.fileno())
            if not stat.S_ISREG(st.st_mode) or st.st_uid != self.owner or st.st_mode & 0o077:
                raise Denied('UNSAFE_AUDIT_FILE')
            fcntl.flock(stream, fcntl.LOCK_EX)
            end = stream.seek(0, os.SEEK_END)
            prev = '0' * 64
            if end:
                stream.seek(max(0, end - 8192))
                tail = stream.read(8192)
                if not tail.endswith(b'\n'):
                    raise Denied('AUDIT_CHAIN_INVALID')
                record = parse_json(tail.splitlines()[-1])
                if not isinstance(record, dict) or not re.fullmatch(r'[0-9a-f]{64}', str(record.get('hash', ''))):
                    raise Denied('AUDIT_CHAIN_INVALID')
                prev = record['hash']
                old = dict(record); old.pop('hash')
                if hashlib.sha256(canonical(old)).hexdigest() != prev:
                    raise Denied('AUDIT_CHAIN_INVALID')
            payload = {'time': utc(), 'previous': prev, **event}
            digest = hashlib.sha256(canonical(payload)).hexdigest()
            stream.write(canonical({**payload, 'hash': digest}) + b'\n')
            os.fsync(stream.fileno())
            return digest


def verify_audit(path: pathlib.Path = AUDIT, owner: int = 0) -> dict:
    assert_private_dir(path.parent, owner)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    previous, count = '0' * 64, 0
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != owner or info.st_mode & 0o077:
            raise Denied('UNSAFE_AUDIT_FILE')
        fcntl.flock(stream, fcntl.LOCK_SH)
        while line := stream.readline(8193):
            if len(line) > 8192 or not line.endswith(b'\n'):
                raise Denied('AUDIT_CHAIN_INVALID')
            record = parse_json(line)
            if not isinstance(record, dict) or record.get('previous') != previous:
                raise Denied('AUDIT_CHAIN_INVALID')
            digest = record.pop('hash', None)
            if not isinstance(digest, str) or hashlib.sha256(canonical(record)).hexdigest() != digest:
                raise Denied('AUDIT_CHAIN_INVALID')
            previous = digest; count += 1
    return {'ok': True, 'code': 'AUDIT_CHAIN_VERIFIED', 'records': count, 'head_sha256': previous}


def argv_for(request: Request, simulation: bool = False) -> list[str]:
    action, args = request.action, request.args
    if action == 'host.status': return []
    if action == 'package.status':
        return ['/usr/bin/dpkg-query', '-W', '-f=${db:Status-Status}\t${Version}\n', '--', args['package']]
    if action == 'package.index_update':
        return ['/usr/bin/apt-get', '-o', 'APT::Color=0', '-o', 'Acquire::Retries=0', 'update']
    if action in ('package.install', 'package.upgrade'):
        argv = ['/usr/bin/apt-get', '-o', 'APT::Color=0', '-o', 'Acquire::Retries=0',
                '--no-remove', '--no-install-recommends']
        if action == 'package.upgrade': argv.append('--only-upgrade')
        argv.append('--simulate' if simulation else '--assume-yes')
        return [*argv, 'install', args['package']]
    if action == 'service.status':
        return ['/usr/bin/systemctl', 'show', '--no-pager', '--property=LoadState,ActiveState,SubState,UnitFileState', '--', args['unit']]
    if action.startswith('service.'):
        return ['/usr/bin/systemctl', '--no-pager', '--no-ask-password', action.split('.')[1], '--', args['unit']]
    raise Denied('UNKNOWN_ACTION')


@dataclasses.dataclass
class Execution:
    exit_code: int | None
    timed_out: bool
    duration_ms: int
    stdout: bytes
    stderr: bytes
    stdout_bytes: int
    stderr_bytes: int
    stdout_sha256: str
    stderr_sha256: str
    launch_error: str | None = None

    def evidence(self) -> dict:
        return {'exit_code': self.exit_code, 'timed_out': self.timed_out, 'duration_ms': self.duration_ms,
                'stdout_bytes': self.stdout_bytes, 'stderr_bytes': self.stderr_bytes,
                'stdout_sha256': self.stdout_sha256, 'stderr_sha256': self.stderr_sha256,
                'capture_truncated': self.stdout_bytes > len(self.stdout) or self.stderr_bytes > len(self.stderr),
                'launch_error': self.launch_error}


def run_command(argv: list[str], timeout: int) -> Execution:
    started = time.monotonic()
    out = [bytearray(), bytearray()]; counts = [0, 0]; digests = [hashlib.sha256(), hashlib.sha256()]
    timed_out = False; error = None; code = None
    try:
        process = subprocess.Popen(argv, cwd='/', env=ENV, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE, start_new_session=True, close_fds=True)
    except OSError:
        error = 'COMMAND_UNAVAILABLE'
    else:
        assert process.stdout is not None and process.stderr is not None
        deadline = started + timeout
        with selectors.DefaultSelector() as selector:
            selector.register(process.stdout, selectors.EVENT_READ, 0)
            selector.register(process.stderr, selectors.EVENT_READ, 1)
            while selector.get_map():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    timed_out = True
                    break
                for key, _ in selector.select(min(remaining, 0.25)):
                    block = os.read(key.fileobj.fileno(), 8192); i = key.data
                    if not block:
                        selector.unregister(key.fileobj)
                        continue
                    counts[i] += len(block); digests[i].update(block)
                    out[i].extend(block[:max(0, MAX_CAPTURE-len(out[i]))])
        if timed_out:
            # Kill a hung command and its tool processes. For apt, the audit
            # explicitly reports an uncertain partial operation; never retry.
            try: os.killpg(process.pid, signal.SIGTERM)
            except ProcessLookupError: pass
        try:
            code = process.wait(timeout=2 if timed_out else max(0.1, deadline-time.monotonic()))
        except subprocess.TimeoutExpired:
            timed_out = True
            try: os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError: pass
            code = process.wait()
        finally:
            process.stdout.close(); process.stderr.close()
    return Execution(code, timed_out, int((time.monotonic()-started)*1000), bytes(out[0]), bytes(out[1]),
                     *counts, digests[0].hexdigest(), digests[1].hexdigest(), error)


def host_status() -> dict:
    release = {}
    try:
        with open('/etc/os-release', encoding='utf-8') as stream:
            for line in stream:
                key, _, value = line.partition('=')
                if key in {'ID', 'VERSION_ID', 'PRETTY_NAME'}:
                    release[key] = value.strip().strip('"')[:128]
    except OSError: pass
    disk = shutil.disk_usage('/')
    mem = {}
    try:
        with open('/proc/meminfo', encoding='ascii') as stream:
            for line in stream:
                key, _, value = line.partition(':')
                if key in {'MemTotal', 'MemAvailable'}:
                    mem[key + '_bytes'] = int(value.strip().split()[0])*1024
    except (OSError, ValueError, IndexError): pass
    try:
        with open('/proc/uptime', encoding='ascii') as stream:
            uptime = float(stream.read(128).split()[0])
    except (OSError, ValueError, IndexError): uptime = None
    return {'os': release, 'kernel': os.uname().release, 'architecture': os.uname().machine,
            'cpu_count': os.cpu_count(), 'root_fs_bytes': {'total': disk.total, 'free': disk.free},
            'memory': mem, 'uptime_seconds': uptime, 'systemd_runtime': os.path.isdir('/run/systemd/system'),
            'observed_at': utc()}


def query_metadata(request: Request, result: Execution) -> dict:
    # No raw process output is exposed. Only documented metadata from fixed
    # query commands, filtered to small strings, is returned.
    if result.exit_code != 0 or result.timed_out: return {}
    text = result.stdout.decode('utf-8', errors='replace').strip()
    clean = lambda v: re.sub(r'[\x00-\x1f\x7f-\x9f]', '', v)[:160]
    if request.action == 'package.status':
        fields = text.split('\t', 1)
        if len(fields) == 2: return {'status': clean(fields[0]), 'version': clean(fields[1])}
    if request.action == 'service.status':
        values = {}
        for item in text.splitlines():
            key, _, val = item.partition('=')
            if key in {'LoadState', 'ActiveState', 'SubState', 'UnitFileState'}:
                values[key] = clean(val)
        return values
    return {}


class Engine:
    def __init__(self, policy: Policy, approvals: ApprovalStore, audit: AuditLog,
                 runner: Callable[[list[str], int], Execution] = run_command):
        self.policy, self.approvals, self.audit, self.runner = policy, approvals, audit, runner

    def handle(self, raw: Any, uid: int) -> dict:
        # Do not log unvalidated raw strings: malformed inputs may contain secrets.
        request = None; evidence = None; ran = False
        try:
            if uid != 0 and uid not in self.policy.allowed_uids: raise Denied('PEER_NOT_AUTHORIZED')
            request = Request.parse(raw)
            self.policy.check(request, uid)
            base = {'request_id': request.request_id, 'action': request.action, 'args': request.args,
                    'dry_run': request.dry_run, 'peer_uid': uid}
            self.audit.append({'event': 'request', **base})
            if request.dry_run:
                plan = {'argv': argv_for(request), 'mutation': request.mutation,
                        'owner_approval_required': request.mutation, 'execution_performed': False}
                if request.action in ('package.install', 'package.upgrade'):
                    simulation = self.runner(argv_for(request, simulation=True), 20)
                    plan['simulation'] = simulation.evidence()
                    # No owner approval is consumed by a read-only apt simulation.
                    result = {'ok': simulation.exit_code == 0 and not simulation.timed_out,
                              'code': 'DRY_RUN_SIMULATED' if simulation.exit_code == 0 and not simulation.timed_out else 'DRY_RUN_SIMULATION_FAILED',
                              **base, 'plan': plan, 'executed': False}
                    evidence = simulation.evidence()
                else:
                    result = {'ok': True, 'code': 'DRY_RUN_PLANNED', **base, 'plan': plan, 'executed': False}
            elif request.action == 'host.status':
                result = {'ok': True, 'code': 'HOST_STATUS_OBSERVED', **base, 'data': host_status(), 'executed': False}
            else:
                if request.mutation:
                    self.approvals.consume(request, uid)
                    # Must be durably auditable *before* mutation; no command if audit fails.
                    self.audit.append({'event': 'mutation_approved', **base})
                timeout = 300 if request.action.startswith('package.') and request.mutation else 60 if request.mutation else 15
                ran = True
                execution = self.runner(argv_for(request), timeout)
                evidence = execution.evidence()
                ok = bool(execution.exit_code == 0 and not execution.timed_out and not execution.launch_error)
                result = {'ok': ok, 'code': 'COMMAND_SUCCEEDED' if ok else 'COMMAND_TIMED_OUT_VERIFY_STATE' if execution.timed_out else execution.launch_error or 'COMMAND_FAILED',
                          **base, 'executed': execution.launch_error is None, 'state_verified': not request.mutation and ok,
                          'evidence': evidence, 'data': query_metadata(request, execution)}
            result['audit_sha256'] = self.audit.append({'event': 'outcome', **base, 'code': result['code'], 'ok': result['ok'], 'evidence': evidence})
            return result
        except (Denied, OSError, ValueError, TypeError, RecursionError) as err:
            code = err.code if isinstance(err, Denied) else 'LOCAL_ENGINE_ERROR'
            if ran:
                code = 'OPERATION_OUTCOME_UNCERTAIN_VERIFY_STATE'
            event = {'event': 'denied_or_error', 'peer_uid': uid, 'code': code,
                     'request_id': request.request_id if request else None, 'action': request.action if request else None,
                     'evidence': evidence}
            try: digest = self.audit.append(event)
            except (OSError, Denied, ValueError): digest = None
            return {'ok': False, 'code': code, 'request_id': request.request_id if request else None,
                    'executed': ran, 'evidence': evidence, 'audit_sha256': digest}


def handle_connection(conn: socket.socket, engine: Engine) -> None:
    conn.settimeout(4.0)
    try:
        _, uid, _ = struct.unpack('=iII', conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize('=iII')))
        if uid != 0 and uid not in engine.policy.allowed_uids:
            result = engine.handle(None, uid)
        else:
            raw = b''
            deadline = time.monotonic() + 4.0
            while b'\n' not in raw and len(raw) <= MAX_REQUEST:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError('request deadline')
                conn.settimeout(remaining)
                block = conn.recv(min(1024, MAX_REQUEST + 1 - len(raw)))
                if not block: break
                raw += block
            if len(raw) > MAX_REQUEST or not raw.endswith(b'\n') or raw.count(b'\n') != 1:
                try: engine.audit.append({'event':'invalid_frame','peer_uid':uid,'code':'INVALID_FRAME'})
                except (Denied,OSError): pass
                result = {'ok': False, 'code': 'INVALID_FRAME'}
            else:
                try: result = engine.handle(parse_json(raw[:-1]), uid)
                except Denied as exc:
                    try: engine.audit.append({'event':'invalid_frame','peer_uid':uid,'code':exc.code})
                    except (Denied,OSError): pass
                    result = {'ok': False, 'code': exc.code}
        payload = canonical(result) + b'\n'
        if len(payload) > MAX_RESPONSE: payload = b'{"ok":false,"code":"RESPONSE_TOO_LARGE"}\n'
        conn.settimeout(4.0); conn.sendall(payload)
    except (OSError, struct.error): pass


def serve_systemd(engine: Engine) -> None:
    if os.geteuid() != 0 or os.getenv('LISTEN_PID') != str(os.getpid()) or os.getenv('LISTEN_FDS') != '1':
        raise Denied('ROOT_SYSTEMD_SOCKET_REQUIRED')
    listener = socket.socket(fileno=3)
    if listener.family != socket.AF_UNIX or listener.getsockname() != SOCKET:
        raise Denied('UNEXPECTED_SOCKET')
    with listener:
        while True:
            conn, _ = listener.accept()
            with conn: handle_connection(conn, engine)


def socket_client(request: Request, socket_path: str = SOCKET) -> dict:
    # Reject redirected symlinks and differently owned sockets. Production uses
    # fixed systemd socket path and root owner. Peer identity to the server is
    # verified again via kernel SO_PEERCRED.
    st = os.lstat(socket_path)
    if not stat.S_ISSOCK(st.st_mode) or st.st_uid != 0 or st.st_mode & 0o007:
        raise Denied('UNSAFE_ENGINE_SOCKET')
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        conn.settimeout(330)
        conn.connect(socket_path)
        _, peer_uid, _ = struct.unpack('=iII', conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize('=iII')))
        if peer_uid != 0: raise Denied('ENGINE_PEER_NOT_ROOT')
        conn.sendall(canonical(dataclasses.asdict(request)) + b'\n')
        buffer = b''
        while b'\n' not in buffer and len(buffer) <= MAX_RESPONSE:
            block = conn.recv(min(4096, MAX_RESPONSE + 1 - len(buffer)))
            if not block: break
            buffer += block
        if len(buffer) > MAX_RESPONSE or not buffer.endswith(b'\n') or buffer.count(b'\n') != 1:
            raise Denied('INVALID_ENGINE_RESPONSE')
        answer = parse_json(buffer[:-1])
        if not isinstance(answer, dict): raise Denied('INVALID_ENGINE_RESPONSE')
        return answer


def make_request(options: argparse.Namespace, dry_run: bool) -> Request:
    args = {}
    for key in ('package', 'unit'):
        if getattr(options, key, None) is not None: args[key] = getattr(options, key)
    return Request.parse({'request_id': options.id or uuid.uuid4().hex, 'action': options.action, 'args': args, 'dry_run': dry_run})


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest='subcommand', required=True)
    subs.add_parser('catalog', help='show typed actions')
    subs.add_parser('serve', help='root-owned systemd socket daemon')
    subs.add_parser('verify-audit', help='root owner verifies full audit hash chain')
    for name in ('plan', 'run', 'local-check', 'approve'):
        sub = subs.add_parser(name)
        sub.add_argument('action', choices=sorted(ACTIONS))
        sub.add_argument('--package'); sub.add_argument('--unit'); sub.add_argument('--id')
        if name == 'approve':
            sub.add_argument('--uid', required=True, type=int); sub.add_argument('--ttl', default=300, type=int)
            sub.add_argument('--confirm', action='store_true', help='root explicitly authorizes this exact action')
    options = parser.parse_args(argv)
    try:
        if options.subcommand == 'catalog':
            answer = {'ok': True, 'actions': [{'action': key, 'argument': arg, 'owner_approval_required': mutation}
                                             for key, (arg, mutation) in ACTIONS.items()],
                      'arbitrary_shell': False, 'remote_execution': False}
        elif options.subcommand == 'verify-audit':
            if os.geteuid() != 0: raise Denied('ROOT_REQUIRED')
            answer = verify_audit()
        elif options.subcommand == 'serve':
            if os.geteuid() != 0: raise Denied('ROOT_SYSTEMD_SOCKET_REQUIRED')
            engine = Engine(load_policy(), ApprovalStore(APPROVALS), AuditLog(AUDIT))
            serve_systemd(engine); return 0
        else:
            request = make_request(options, options.subcommand == 'plan')
            if options.subcommand == 'approve':
                if os.geteuid() != 0 or not options.confirm or not options.id:
                    raise Denied('ROOT_OWNER_CONFIRMATION_REQUIRED')
                load_policy().check(request, options.uid)
                if not request.mutation or not 1 <= options.ttl <= 900: raise Denied('INVALID_APPROVAL')
                audit = AuditLog(AUDIT)
                audit.append({'event': 'owner_approval_requested', **request.authorization_payload(options.uid), 'ttl_seconds': options.ttl})
                approvals = ApprovalStore(APPROVALS)
                approvals.create(request, options.uid, options.ttl)
                try:
                    audit.append({'event': 'owner_approval_created', **request.authorization_payload(options.uid), 'ttl_seconds': options.ttl})
                except (OSError, Denied):
                    (approvals.directory / request.request_id).unlink(missing_ok=True)
                    raise
                answer = {'ok': True, 'code': 'OWNER_APPROVAL_CREATED', **request.authorization_payload(options.uid), 'ttl_seconds': options.ttl}
            elif options.subcommand == 'local-check':
                if request.mutation: raise Denied('LOCAL_CHECK_READ_ONLY')
                if request.action == 'host.status':
                    answer = {'ok': True, 'code': 'HOST_STATUS_OBSERVED', 'data': host_status()}
                else:
                    execution = run_command(argv_for(request), 15)
                    answer = {'ok': execution.exit_code == 0 and not execution.timed_out, 'evidence': execution.evidence(),
                              'data': query_metadata(request, execution)}
            else:
                answer = socket_client(request)
        print(json.dumps(answer, ensure_ascii=False))
        return 0 if answer['ok'] else 1
    except (Denied, OSError, ValueError) as err:
        print(json.dumps({'ok': False, 'code': err.code if isinstance(err, Denied) else 'LOCAL_ENGINE_UNAVAILABLE'}))
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
