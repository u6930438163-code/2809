import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { secureOperator } from './access';
import { resolveSafeWorkspacePath } from './infra';

test('workspace blocks protected paths and escapes', () => {
  for (const name of ['../other', '.env', '.git/config', 'data/db.sqlite', 'a/private.pem'])
    assert.throws(() => resolveSafeWorkspacePath(name));
  assert.ok(resolveSafeWorkspacePath('server.ts').endsWith('server.ts'));
});

test('operator session, CSRF, MCP scope, logout and throttling', async t => {
  const app = express();
  const token = randomBytes(32).toString('hex');
  const machine = randomBytes(32).toString('hex');
  secureOperator(app, { OPERATOR_TOKEN: token, MCP_WRITE_TOKEN: machine });
  app.use((_req,res) => res.sendStatus(204));
  const s = app.listen(0,'127.0.0.1');
  t.after(() => {s.close();});
  await once(s,'listening');
  const a = s.address();
  assert.ok(a && typeof a !== 'string');
  const origin = 'http://127.0.0.1:'+a.port;
  const post = (path:string, headers:Record<string,string>, body='') =>
    fetch(origin+path,{method:'POST',headers,body,redirect:'manual'});
  assert.equal((await post('/api/github/sync/run',{origin})).status,401);
  const authorization = 'Bearer '+machine;
  assert.equal((await post('/api/mcp',{authorization})).status,204);
  assert.equal((await post('/api/github/sync/run',{authorization})).status,403);
  const login = await post('/login',{origin,'content-type':'application/x-www-form-urlencoded'},'token='+token);
  assert.equal(login.status,303);
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await post('/api/mcp',{cookie,origin:'https://invalid.example'})).status,403);
  assert.equal((await post('/api/mcp',{cookie,origin})).status,204);
  assert.equal((await post('/logout',{cookie,origin})).status,303);
  assert.equal((await post('/api/mcp',{cookie,origin})).status,401);
  for(let i=0;i<9;i++) assert.equal((await post('/login',{origin})).status,401);
  assert.equal((await post('/login',{origin})).status,429);
});
