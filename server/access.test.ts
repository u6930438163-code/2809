import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { secureOperator } from './access';
import { resolveSafeWorkspacePath } from './infra';

const renderChallenge = (digits:string) => digits;
async function fields(url:string) {
  const r = await fetch(url+'/api/auth/captcha');
  assert.equal(r.headers.get('cache-control'),'no-store');
  const {captchaId,image} = await r.json() as {captchaId:string;image:string};
  return {captchaId,captcha:image,pin:'2809'};
}

test('workspace blocks protected paths and escapes', () => {
  for (const name of [
    '../other',
    '.env',
    '.git/config',
    'data/db.sqlite',
    'private/ebon_hawk_28_agent/manifest.json',
    'a/private.pem',
  ])
    assert.throws(() => resolveSafeWorkspacePath(name));
  assert.ok(resolveSafeWorkspacePath('server.ts').endsWith('server.ts'));
});

test('operator session, CSRF, MCP scope, logout and throttling', async t => {
  const app = express();
  const token = randomBytes(32).toString('hex');
  const machine = randomBytes(32).toString('hex');
  secureOperator(app, { OPERATOR_TOKEN: token, MCP_WRITE_TOKEN: machine }, { renderChallenge });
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
  const unauthMcp = await post('/mcp',{});
  assert.equal(unauthMcp.status,401);
  assert.equal(unauthMcp.headers.get('www-authenticate'),'Bearer');
  const authorization = 'Bearer '+machine;
  assert.equal((await post('/api/mcp',{authorization})).status,204);
  assert.equal((await post('/mcp',{authorization})).status,204);
  assert.equal((await post('/mcp',{authorization,origin:'https://evil.example'})).status,403);
  assert.equal((await post('/api/github/sync/run',{authorization})).status,403);
  const login = await post('/login',{origin,'content-type':'application/x-www-form-urlencoded'},new URLSearchParams({token,...await fields(origin)}).toString());
  assert.equal(login.status,303);
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await post('/api/mcp',{cookie,origin:'https://invalid.example'})).status,403);
  assert.equal((await post('/api/mcp',{cookie,origin})).status,204);
  assert.equal((await post('/logout',{cookie,origin})).status,303);
  assert.equal((await post('/api/mcp',{cookie,origin})).status,401);
  for(let i=0;i<9;i++) assert.equal((await post('/login',{origin})).status,401);
  assert.equal((await post('/login',{origin})).status,429);
});

test('Bearer JSON login works without cookies (iframe-safe), trims pasted whitespace, honors X-Forwarded-Host, and issues single-use WS tickets', async (t) => {
  const app = express();
  const token = randomBytes(32).toString('hex');
  const authorizeSocket = secureOperator(
    app,
    { OPERATOR_TOKEN: token, APP_URL: 'https://ais-dev-demo.run.app' },
    { ephemeralStore: true, renderChallenge }
  );
  app.get('/api/protected', (_req, res) => res.json({ ok: true }));
  app.post('/api/protected', (_req, res) => res.json({ mutated: true }));

  const s = app.listen(0, '127.0.0.1');
  t.after(() => {
    s.close();
  });
  await once(s, 'listening');
  const a = s.address();
  assert.ok(a && typeof a !== 'string');
  const baseUrl = 'http://127.0.0.1:' + a.port;

  // Unauthenticated /api/protected returns 401
  assert.equal((await fetch(baseUrl + '/api/protected')).status, 401);

  // Login behind reverse proxy with pasted whitespace around OPERATOR_TOKEN
  const loginResp = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ais-dev-demo.run.app',
      'X-Forwarded-Host': 'ais-dev-demo.run.app',
      'X-Forwarded-Proto': 'https',
    },
    body: JSON.stringify({ ...await fields(baseUrl), token: `  ${token}\n` }),
  });
  assert.equal(loginResp.status, 200);
  const loginData = (await loginResp.json()) as { ok: boolean; sessionToken: string; mode: string };
  assert.equal(loginData.ok, true);
  assert.equal(loginData.mode, 'env_token');
  assert.ok(loginData.sessionToken.length >= 64);

  // Cookie-less Bearer access succeeds (iframe third-party cookie blocking immunity!)
  const authHeaders = {
    Authorization: `Bearer ${loginData.sessionToken}`,
    'X-Requested-With': 'Bastilla-UI',
    Origin: 'https://ais-dev-demo.run.app',
    'X-Forwarded-Host': 'ais-dev-demo.run.app',
    'X-Forwarded-Proto': 'https',
  };
  assert.equal((await fetch(baseUrl + '/api/protected', { headers: authHeaders })).status, 200);
  assert.equal(
    (await fetch(baseUrl + '/api/protected', { method: 'POST', headers: authHeaders })).status,
    200
  );

  // Single-use WebSocket ticket works once and rejects reuse
  const ticketResp = await fetch(baseUrl + '/api/auth/ws-ticket', {
    method: 'POST',
    headers: authHeaders,
  });
  assert.equal(ticketResp.status, 200);
  const { ticket } = (await ticketResp.json()) as { ticket: string };
  assert.ok(ticket.length >= 32);

  const mockReq = {
    url: `/ws/terminal?cols=80&rows=24&ticket=${ticket}`,
    headers: {
      host: '127.0.0.1:' + a.port,
      origin: 'https://ais-dev-demo.run.app',
      'x-forwarded-host': 'ais-dev-demo.run.app',
      'x-forwarded-proto': 'https',
    },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as import('node:http').IncomingMessage;

  const validFn = authorizeSocket(mockReq);
  assert.ok(validFn && validFn());
  // Reusing the same single-use ticket must fail
  assert.equal(authorizeSocket(mockReq), null);

  // Login behind reverse proxy on Shared App URL (ais-pre-*) even when proxy rewrites Host without X-Forwarded-Host
  const sharedProxyLogin = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'Bastilla-UI',
      Origin: 'https://ais-pre-demo.run.app',
    },
    body: JSON.stringify({ ...await fields(baseUrl), token }),
  });
  assert.equal(sharedProxyLogin.status, 200);

  // Logout revokes the Bearer session immediately
  assert.equal(
    (await fetch(baseUrl + '/api/auth/logout', { method: 'POST', headers: authHeaders })).status,
    200
  );
  assert.equal((await fetch(baseUrl + '/api/protected', { headers: authHeaders })).status, 401);
});

test('first-run operator passcode claim works once, locks out second claim, and logs operator in', async (t) => {
  const app = express();
  const setupKey = randomBytes(32).toString('hex');
  secureOperator(app, { OPERATOR_SETUP_KEY: setupKey }, { ephemeralStore: true, renderChallenge });
  app.get('/api/protected', (_req, res) => res.json({ ok: true }));

  const s = app.listen(0, '127.0.0.1');
  t.after(() => {
    s.close();
  });
  await once(s, 'listening');
  const a = s.address();
  assert.ok(a && typeof a !== 'string');
  const origin = 'http://127.0.0.1:' + a.port;

  // Initially setup_required
  const status1 = (await (await fetch(origin + '/api/auth/status')).json()) as { mode: string };
  assert.equal(status1.mode, 'setup_required');

  const anonymous = await fetch(origin + '/api/auth/setup', {
    method:'POST', headers:{'Content-Type':'application/json', Origin:origin},
    body:JSON.stringify({ ...await fields(origin),passcode:'unverified-operator'})
  });
  assert.equal(anonymous.status,403);
  // Short passcode rejected
  const weak = await fetch(origin + '/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ ...await fields(origin), setupKey, passcode: 'short' }),
  });
  assert.equal(weak.status, 400);

  // Valid first-run claim succeeds and issues session token
  const setup = await fetch(origin + '/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ ...await fields(origin), setupKey, passcode: 'Bastilla2810StrongPass!' }),
  });
  assert.equal(setup.status, 201);
  const setupData = (await setup.json()) as { ok: boolean; sessionToken: string };
  assert.equal(setupData.ok, true);
  assert.ok(setupData.sessionToken.length >= 64);

  // Second claim is locked (409)
  const secondClaim = await fetch(origin + '/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ ...await fields(origin), passcode: 'AttackerSecondClaim99!' }),
  });
  assert.equal(secondClaim.status, 409);

  // Protected API works with claimed session token
  assert.equal(
    (
      await fetch(origin + '/api/protected', {
        headers: { Authorization: `Bearer ${setupData.sessionToken}` },
      })
    ).status,
    200
  );

  // Logging in with claimed passcode works; wrong passcode returns 401
  const badLogin = await fetch(origin + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ ...await fields(origin), token: 'WrongPasscode123!' }),
  });
  assert.equal(badLogin.status, 401);

  const goodLogin = await fetch(origin + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ ...await fields(origin), token: 'Bastilla2810StrongPass!' }),
  });
  assert.equal(goodLogin.status, 200);
});

test('login cannot be claimed without a configured bootstrap secret', async t => {
  const app = express();
  secureOperator(app, {}, {ephemeralStore:true, renderChallenge});
  const server = app.listen(0,'127.0.0.1');
  t.after(() => { server.close(); });
  await once(server,'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const origin = 'http://127.0.0.1:' + addr.port;
  const response = await fetch(origin + '/api/auth/setup', {
    method:'POST', headers:{Origin:origin, 'Content-Type':'application/json'},
    body:JSON.stringify({ ...await fields(origin),passcode:randomBytes(20).toString('hex'), setupKey:randomBytes(32).toString('hex')})
  });
  assert.equal(response.status,403);
});

test('public static/Vite ES module GET requests succeed with iframe Origin while /api/* and non-GET remain protected', async (t) => {
  const app = express();
  const token = randomBytes(32).toString('hex');
  secureOperator(app, { OPERATOR_TOKEN: token }, { ephemeralStore: true, renderChallenge });
  app.get('/src/main.tsx', (_req, res) => res.type('text/javascript').send('export {}'));
  app.post('/non-api-action', (_req, res) => res.sendStatus(200));
  app.get('/api/protected', (_req, res) => res.json({ ok: true }));

  const server = app.listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
  });
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = 'http://127.0.0.1:' + addr.port;

  // ES module script loaded in AI Studio preview frame with proxy Origin must NOT 403
  const moduleResp = await fetch(baseUrl + '/src/main.tsx', {
    headers: { Origin: 'https://aistudio.google.com' },
  });
  assert.equal(moduleResp.status, 200);

  // Cross-origin POST on non-API path is still rejected
  const crossPost = await fetch(baseUrl + '/non-api-action', {
    method: 'POST',
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(crossPost.status, 403);

  // Unauthenticated /api/* still strictly returns 401/403
  assert.equal((await fetch(baseUrl + '/api/protected')).status, 401);
  assert.equal(
    (await fetch(baseUrl + '/api/protected', { headers: { Origin: 'https://evil.example' } })).status,
    403
  );

  // Direct OPERATOR_TOKEN bearer authentication succeeds
  const directBearerResp = await fetch(baseUrl + '/api/protected', {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(directBearerResp.status, 200);

  // Cookie-authenticated GET /api/* with Bastilla-UI header works even if proxy rewrites Host
  const login = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'Bastilla-UI',
      Origin: 'https://ais-dev-demo.run.app',
    },
    body: JSON.stringify({ ...await fields(baseUrl), token }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const apiGet = await fetch(baseUrl + '/api/protected', {
    headers: {
      Cookie: cookie,
      'X-Requested-With': 'Bastilla-UI',
      Origin: 'https://ais-dev-demo.run.app',
    },
  });
  assert.equal(apiGet.status, 200);
});

import { challenges } from './captcha';
test('operator challenge rejects wrong code, replay, mismatch and expiry', t => {
  t.mock.timers.enable({apis:['Date'],now:1000});
  const c = challenges(renderChallenge);
  const issue = () => {
    const {captchaId,image} = c.issue()!;
    return {captchaId,captcha:image,pin:'2809'};
  };
  const first = issue();
  assert.equal(c.consume({...first,pin:'0000'}),false);
  assert.equal(c.consume(first),false);
  assert.equal(c.consume({...issue(),captcha:'bad'}),false);
  const valid = issue();
  assert.equal(c.consume(valid),true);
  assert.equal(c.consume(valid),false);
  const expired = issue();
  t.mock.timers.tick(180001);
  assert.equal(c.consume(expired),false);
  assert.match(challenges().issue()!.image,/^data:image\/svg\+xml;base64,/);
});

test('Node MCP bearer scope is carried into both transports', async t=>{
  const app=express(), read='r'.repeat(43), write='w'.repeat(43);
  secureOperator(app,{MCP_AUTH_TOKEN:read,MCP_WRITE_TOKEN:write},{ephemeralStore:true,renderChallenge});
  app.all(['/mcp','/api/mcp'],(_req,res)=>res.json({scope:res.locals.mcpScope}));
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());await once(server,'listening');
  const address=server.address();assert.ok(address&&typeof address!=='string');
  for(const path of ['/mcp','/api/mcp']){
    for(const [token,expected] of [[read,'read'],[write,'write']]){
      const r:Response=await fetch('http://127.0.0.1:'+address.port+path,{method:'POST',headers:{Authorization:'Bearer '+token}});
      assert.equal(r.status,200);assert.equal((await r.json()).scope,expected);
    }
  }
});

test('hardened security headers are present on API and auth routes', async (t) => {
  const app = express();
  const token = randomBytes(32).toString('hex');
  secureOperator(app, { OPERATOR_TOKEN: token }, { ephemeralStore: true, renderChallenge });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const origin = `http://127.0.0.1:${addr.port}`;

  const res = await fetch(`${origin}/api/auth/captcha`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
  assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(res.headers.get('pragma'), 'no-cache');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('Firebase Hosting origin gets strict CORS/CORP allowlist while untrusted cross-origins and hijacked WS tickets are denied', async (t) => {
  const app = express();
  const token = randomBytes(32).toString('hex');
  const authorizeSocket = secureOperator(app, { OPERATOR_TOKEN: token }, { ephemeralStore: true, renderChallenge });
  app.get('/api/protected', (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const fbOrigin = 'https://gen-lang-client-0695096289.web.app';

  // Preflight allowed for Firebase Hosting origin (no wildcard)
  const okPreflight = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'OPTIONS',
    headers: { Origin: fbOrigin },
  });
  assert.equal(okPreflight.status, 204);
  assert.equal(okPreflight.headers.get('access-control-allow-origin'), fbOrigin);
  assert.equal(okPreflight.headers.get('cross-origin-resource-policy'), 'cross-origin');

  // Preflight blocked for evil origin
  const badPreflight = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(badPreflight.status, 403);
  assert.equal(badPreflight.headers.get('access-control-allow-origin'), null);

  // Login + Bearer API + WS ticket from Firebase Hosting origin
  const loginResp = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'Bastilla-UI',
      Origin: fbOrigin,
    },
    body: JSON.stringify({ ...await fields(baseUrl), token }),
  });
  assert.equal(loginResp.status, 200);
  assert.equal(loginResp.headers.get('access-control-allow-origin'), fbOrigin);
  const { sessionToken } = (await loginResp.json()) as { sessionToken: string };

  const ticketResp = await fetch(`${baseUrl}/api/auth/ws-ticket`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      'X-Requested-With': 'Bastilla-UI',
      Origin: fbOrigin,
    },
  });
  assert.equal(ticketResp.status, 200);
  const { ticket } = (await ticketResp.json()) as { ticket: string };

  // Evil origin cannot redeem WS ticket (and ticket isn't consumed by rejected origin)
  const evilWsReq = {
    url: `/ws/terminal?cols=100&rows=28&ticket=${ticket}`,
    headers: { host: `127.0.0.1:${addr.port}`, origin: 'https://evil.example' },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as import('node:http').IncomingMessage;
  assert.equal(authorizeSocket(evilWsReq), null);

  // Allowlisted Firebase Hosting origin redeems single-use WS ticket cleanly
  const okWsReq = {
    url: `/ws/terminal?cols=100&rows=28&ticket=${ticket}`,
    headers: { host: `127.0.0.1:${addr.port}`, origin: fbOrigin },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as import('node:http').IncomingMessage;
  const validator = authorizeSocket(okWsReq);
  assert.ok(validator && validator());
});


