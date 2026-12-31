import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const cli = new URL('../bastillaos/system-package/bin/bastilla-agent-accounts', import.meta.url);

test('agent account script parses as bash', () => {
  const result = spawnSync('bash', ['-n', cli.pathname], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('status checks four real Unix identities and is non-destructive', () => {
  const result = spawnSync('bash', [cli.pathname, 'status'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  for (const agent of ['alex', 'aria', 'astyria', 'aurelius']) {
    assert.match(result.stdout, new RegExp('bastilla-' + agent + ':'));
  }
});

test('single-agent edition always denies other agent provisioning and broad root grants', () => {
  const source = readFileSync(cli, 'utf8');
  assert.match(source, /Unbounded root grants are disabled/);
  assert.match(source, /Extra agent account provisioning is disabled/);
  for(const args of [['grant-root'],['grant-root','--confirm','FULL_ROOT_FOR_FOUR_AGENTS'],['provision']]) {
    const result = spawnSync('bash', [cli.pathname,...args], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr,/disabled/i);
  }
});
