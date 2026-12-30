import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import express from 'express';

const cookie = '__Host-bastilla';
const lifetime = 8 * 3600000;
function matches(value: unknown, key: string) {
  if (typeof value !== 'string' || key.length < 32 || value.length > 1024) return false;
  const a = Buffer.from(value), b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function secureOperator(app: express.Express, env = process.env) {
  const key = env.OPERATOR_TOKEN?.trim() || '';
  const mcp = env.MCP_WRITE_TOKEN?.trim() || '';
  const sessions = new Map<string, number>();
  const buckets = new Map<string, { until: number; count: number }>();
  function limited(req: IncomingMessage, kind: string, max: number) {
    const id = kind + ':' + req.socket.remoteAddress;
    const now = Date.now();
    let b = buckets.get(id);
    if (!b || b.until <= now) {
      if (buckets.size >= 4096) {
        for (const [k,v] of buckets) if (v.until <= now) buckets.delete(k);
        if (buckets.size >= 4096) return true;
      }
      b = { until: now + 60000, count: 0 };
      buckets.set(id, b);
    }
    return ++b.count > max;
  }
  function same(req: IncomingMessage) {
    const host = req.headers.host;
    if (!host) return false;
    const expected = env.OPERATOR_ORIGIN?.trim() ||
      (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? 'http://' : 'https://') + host;
    return req.headers.origin === expected;
  }
  function session(req: IncomingMessage) {
    const id = req.headers.cookie?.split(/;\s*/).find(x => x.startsWith(cookie + '='))?.slice(cookie.length + 1);
    return id && (sessions.get(id) || 0) > Date.now() ? id : '';
  }
  app.disable('x-powered-by');
  app.use((req,res,next) => {
    res.set('X-Content-Type-Options','nosniff').set('Referrer-Policy','no-referrer');
    if (limited(req,'all',2400)) return res.sendStatus(429);
    if (req.path.startsWith('/api/') || req.path === '/login') res.set('Cache-Control','no-store');
    if (req.method === 'POST' && req.path === '/api/github/webhook') {
      if (limited(req,'hook',60)) return res.sendStatus(429);
      return next(); // Dedicated HMAC verification before JSON parsing.
    }
    if (req.method === 'POST' && req.path === '/api/mcp' && !req.headers.origin &&
        matches(req.headers.authorization?.replace(/^Bearer /,''),mcp) &&
        req.headers.authorization?.startsWith('Bearer ')) {
      if (limited(req,'mcp',120)) return res.sendStatus(429);
      return next();
    }
    if (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate')
      return res.sendStatus(403);
    if ((req.headers.origin || !['HEAD','GET'].includes(req.method)) && !same(req))
      return res.sendStatus(403);
    if (req.path === '/login' && req.method === 'POST') {
      if (limited(req,'login',10)) return res.sendStatus(429);
      return next();
    }
    if (!session(req)) {
      if (req.method === 'GET' && req.path === '/api/health') return res.json({ok:true});
      if (req.method !== 'GET' || req.path !== '/') return res.sendStatus(401);
      res.set('Cache-Control','no-store').set('Content-Security-Policy',"default-src 'none'; form-action 'self'; base-uri 'none'");
      if (key.length < 32) return res.send('Ustaw OPERATOR_TOKEN w Secrets (minimum 32 znaki) i uruchom ponownie.');
      return res.send('<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>System 2810</title><h1>System 2810</h1><form action="/login" method="post"><label>Token operatora <input type=password name=token required autocomplete=current-password></label> <button>Zaloguj</button></form>');
    }
    if (req.method === 'POST' && req.path === '/logout') {
      sessions.delete(session(req));
      res.set('Set-Cookie',cookie+'=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0');
      return res.redirect(303,'/');
    }
    if (req.path.toLowerCase().startsWith('/api/') && limited(req,'api',360)) return res.sendStatus(429);
    if (req.method !== 'GET' && limited(req,'write',90)) return res.sendStatus(429);
    next();
  });
  app.post('/login',express.urlencoded({extended:false,limit:'2kb'}),(req,res) => {
    if (!matches(req.body?.token,key)) return res.sendStatus(401);
    const id = randomBytes(32).toString('hex');
    if (sessions.size >= 32) sessions.delete(sessions.keys().next().value!);
    sessions.set(id,Date.now()+lifetime);
    res.set('Set-Cookie',cookie+'='+id+'; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=28800');
    res.redirect(303,'/');
  });
  return (req: IncomingMessage) => {
    if (!same(req) || limited(req,'ws',20)) return null;
    const id = session(req);
    return id ? () => (sessions.get(id) || 0) > Date.now() : null;
  };
}
