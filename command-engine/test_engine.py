import dataclasses
import hashlib
import json
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import uuid
from unittest.mock import patch

from engine import (ACTIONS, ApprovalStore, AuditLog, Denied, Engine, Execution,
                    Policy, Request, argv_for, canonical, handle_connection,
                    parse_json, run_command, verify_audit)


UID = os.getuid()
AGENT_UID = UID or 1000
OTHER_UID = AGENT_UID + 1


def raw(action='host.status', args=None, dry_run=False, rid=None):
    return {'request_id': rid or uuid.uuid4().hex, 'action': action,
            'args': args or {}, 'dry_run': dry_run}


def fake_result(stdout=b'', stderr=b'', exit_code=0, timed_out=False):
    return Execution(exit_code, timed_out, 12, stdout, stderr, len(stdout), len(stderr),
                     hashlib.sha256(stdout).hexdigest(), hashlib.sha256(stderr).hexdigest())


class EngineTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        folder = pathlib.Path(self.temp.name)
        approvals_dir = folder / 'approvals'; approvals_dir.mkdir(mode=0o700)
        self.approvals = ApprovalStore(approvals_dir, UID)
        self.audit = AuditLog(folder / 'audit', UID)
        self.policy = Policy(frozenset({AGENT_UID}), frozenset({'jq'}), frozenset({'jq'}),
                             frozenset({'example.service'}), True)
        self.calls = []
        self.response = fake_result(b'installed\t1.7.1\n', b'do not expose secret raw stderr')
        def runner(argv, timeout):
            self.calls.append((argv, timeout)); return self.response
        self.engine = Engine(self.policy, self.approvals, self.audit, runner)

    def entries(self):
        return [json.loads(line) for line in self.audit.path.read_text().splitlines()]

    def test_bad_peer_and_invalid_schema_never_launch_anything_or_log_untrusted_strings(self):
        poison = raw('package.status', {'package': 'jq; curl secret.example'})
        result = self.engine.handle(poison, AGENT_UID)
        self.assertEqual(result['code'], 'INVALID_PACKAGE')
        self.assertEqual(self.engine.handle(raw(), OTHER_UID)['code'], 'PEER_NOT_AUTHORIZED')
        self.assertEqual(self.engine.handle(raw('shell.exec', {'command': 'cat /etc/shadow'}), AGENT_UID)['code'], 'UNKNOWN_ACTION')
        self.assertEqual(self.engine.handle({**raw(), 'uid': 0}, AGENT_UID)['code'], 'INVALID_REQUEST_SCHEMA')
        self.assertEqual(self.calls, [])
        self.assertNotIn('secret.example', self.audit.path.read_text())
        self.assertNotIn('cat /etc/shadow', self.audit.path.read_text())

    def test_plans_never_consume_owner_grant_and_apt_simulation_only(self):
        request = raw('package.install', {'package': 'jq'}, True)
        result = self.engine.handle(request, AGENT_UID)
        self.assertTrue(result['ok'])
        self.assertFalse(result['executed'])
        self.assertEqual(result['code'], 'DRY_RUN_SIMULATED')
        self.assertIn('--simulate', self.calls[0][0])
        self.assertNotIn('--assume-yes', self.calls[0][0])
        self.assertIn('--no-remove', self.calls[0][0])
        plan = self.engine.handle(raw('service.restart', {'unit': 'example.service'}, True), AGENT_UID)
        self.assertTrue(plan['plan']['owner_approval_required'])
        self.assertEqual(len(self.calls), 1)

    def test_mutation_requires_exact_uid_action_args_single_use_owner_approval(self):
        request = raw('package.install', {'package': 'jq'})
        self.assertEqual(self.engine.handle(request, AGENT_UID)['code'], 'OWNER_APPROVAL_REQUIRED')
        self.assertEqual(self.calls, [])
        self.approvals.create(Request.parse(request), AGENT_UID, 120)
        different = {**request, 'action': 'package.upgrade'}
        self.assertEqual(self.engine.handle(different, AGENT_UID)['code'], 'APPROVAL_MISMATCH')
        self.assertEqual(self.calls, [])
        result = self.engine.handle(request, AGENT_UID)
        self.assertTrue(result['ok'])
        self.assertIn('--assume-yes', self.calls[0][0])
        self.assertIn('--no-remove', self.calls[0][0])
        self.assertEqual(self.engine.handle(request, AGENT_UID)['code'], 'OWNER_APPROVAL_REQUIRED')
        self.assertEqual(len(self.calls), 1)
        with self.assertRaisesRegex(Denied, 'APPROVAL_ID_ALREADY_CONSUMED'):
            self.approvals.create(Request.parse(request), AGENT_UID, 120)
        self.assertFalse(result['state_verified'])
        self.assertNotIn('do not expose secret', canonical(result).decode())
        self.assertNotIn('do not expose secret', self.audit.path.read_text())
        self.assertEqual(verify_audit(self.audit.path, UID)['records'], len(self.entries()))

    def test_package_and_service_allowlists_and_critical_service_protection(self):
        for action,args,expected in (
            ('package.install', {'package':'curl'},'PACKAGE_NOT_ALLOWED'),
            ('package.upgrade', {'package':'sudo'},'PROTECTED_PACKAGE'),
            ('package.install', {'package':'foo.*'},'INVALID_PACKAGE'),
            ('service.restart', {'unit':'ssh.service'},'PROTECTED_SERVICE'),
            ('service.restart', {'unit':'other.service'},'SERVICE_NOT_ALLOWED'),
            ('service.stop', {'unit':'bastilla-command.service'},'PROTECTED_SERVICE'),
            ('service.start', {'unit':'x@foo.service'},'PROTECTED_SERVICE'),
        ):
            self.assertEqual(self.engine.handle(raw(action,args),AGENT_UID)['code'],expected)
        self.assertEqual(self.calls, [])

    def test_approval_expired_does_not_run(self):
        request = raw('service.start', {'unit':'example.service'})
        with patch('engine.time.time', return_value=100):
            self.approvals.create(Request.parse(request), AGENT_UID, 1)
        self.assertEqual(self.engine.handle(request, AGENT_UID)['code'], 'APPROVAL_EXPIRED')
        self.assertEqual(self.calls, [])

    def test_status_returns_only_fixed_metadata_and_denies_failed_query(self):
        answer = self.engine.handle(raw('package.status',{'package':'jq'}),AGENT_UID)
        self.assertEqual(answer['data'], {'status':'installed','version':'1.7.1'})
        self.assertEqual(self.calls[0][0][0], '/usr/bin/dpkg-query')
        self.response = fake_result(b'ActiveState=active\nSubState=running\nSecret=hidden\n')
        data = self.engine.handle(raw('service.status', {'unit':'example.service'}),AGENT_UID)['data']
        self.assertEqual(data, {'ActiveState':'active','SubState':'running'})
        self.response = fake_result(b'ActiveState=active\n', exit_code=1)
        failed = self.engine.handle(raw('service.status', {'unit':'example.service'}),AGENT_UID)
        self.assertFalse(failed['ok']); self.assertEqual(failed['data'], {})

    def test_audit_failure_blocks_mutation_and_tamper_detected(self):
        request = raw('service.restart', {'unit':'example.service'})
        self.approvals.create(Request.parse(request), AGENT_UID, 120)
        self.engine.handle(raw(), AGENT_UID)
        path = self.audit.path
        old = path.read_text()
        records = old.splitlines(); record = json.loads(records[-1]); record['code'] = 'made_up'
        records[-1] = json.dumps(record); path.write_text('\n'.join(records)+'\n')
        with self.assertRaisesRegex(Denied, 'AUDIT_CHAIN_INVALID'):
            verify_audit(path, UID)
        self.assertFalse(self.engine.handle(request, AGENT_UID)['ok'])
        self.assertEqual(self.calls, [])

    def test_socket_kernel_peer_credentials_reject_client_supplied_uid(self):
        a, b = socket.socketpair()
        self.addCleanup(a.close); self.addCleanup(b.close)
        thread = threading.Thread(target=handle_connection, args=(a,self.engine)); thread.start()
        payload = {**raw(), 'peer_uid':0}
        b.sendall(canonical(payload)+b'\n')
        result = json.loads(b.recv(32768))
        thread.join(timeout=5)
        self.assertEqual(result['code'],'INVALID_REQUEST_SCHEMA')
        self.assertEqual(self.entries()[-1]['peer_uid'], UID)

    def test_reject_duplicate_keys_and_invalid_utf8(self):
        for value in (b'{"action":"x","action":"y"}', b'\xff', b'{"price":NaN}'):
            with self.assertRaises(Denied): parse_json(value)

    def test_command_timeout_reports_failure_without_automated_retry(self):
        request = raw('service.restart', {'unit':'example.service'})
        self.approvals.create(Request.parse(request), AGENT_UID, 120)
        self.response = fake_result(exit_code=-9, timed_out=True)
        result = self.engine.handle(request, AGENT_UID)
        self.assertFalse(result['ok'])
        self.assertEqual(result['code'], 'COMMAND_TIMED_OUT_VERIFY_STATE')
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.engine.handle(request, AGENT_UID)['code'], 'OWNER_APPROVAL_REQUIRED')

    def test_real_command_runner_bounded_output_and_evidence(self):
        result = run_command(['/usr/bin/python3','-I','-c','print("a"*8192,end="")'],5)
        self.assertEqual(result.exit_code,0)
        self.assertEqual(result.stdout_bytes,8192)
        self.assertEqual(len(result.stdout),4096)
        self.assertTrue(result.evidence()['capture_truncated'])
        self.assertEqual(result.stdout_sha256,hashlib.sha256(b'a'*8192).hexdigest())

    def test_actual_cli_has_read_only_host_status_and_no_shell_catalog(self):
        path = pathlib.Path(__file__).with_name('engine.py')
        report = subprocess.run([sys.executable,'-I',str(path),'local-check','host.status'],capture_output=True,check=True,timeout=10)
        self.assertTrue(json.loads(report.stdout)['ok'])
        catalog = subprocess.run([sys.executable,'-I',str(path),'catalog'],capture_output=True,check=True,timeout=10)
        value = json.loads(catalog.stdout)
        self.assertFalse(value['arbitrary_shell']); self.assertEqual(len(value['actions']),len(ACTIONS))
        denied = subprocess.run([sys.executable,'-I',str(path),'local-check','package.install','--package','jq'],capture_output=True,timeout=10)
        self.assertNotEqual(denied.returncode,0)
        self.assertEqual(json.loads(denied.stdout)['code'],'LOCAL_CHECK_READ_ONLY')

if __name__ == '__main__': unittest.main()
