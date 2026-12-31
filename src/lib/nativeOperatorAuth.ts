import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { createNativeLogin, safeToken } from './nativeLogin';
const login = createNativeLogin();
const parseLogin = express.urlencoded({limit:'4kb',parameterLimit:5,extended:false,inflate:false});

export function nativeOperatorAuth(req: Request, res: Response, next: NextFunction) {
  if (process.env.SVL_NATIVE_MODE !== 'true') return next();
  const host = (req.get('host') || '').toLowerCase();
  const hostMatch = /^(127\.0\.0\.1|localhost)(?::(\d{1,5}))?$/.exec(host);
  if (!hostMatch || (hostMatch[2] ? Number(hostMatch[2]) !== req.socket.localPort : req.socket.localPort !== 80)
      || !['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')) {
    return res.status(403).json({error: 'Native Bastilla requires direct loopback access.'});
  }
  res.set('Cache-Control', 'no-store');
  const origin = req.get('origin');
  if (['cross-site','same-site'].includes(req.get('sec-fetch-site') || '')) return res.status(403).json({error: 'Cross-site access denied.'});
  if (origin && origin !== 'http://' + host && origin !== 'https://' + host) {
    return res.status(403).json({error: 'Cross-origin access denied.'});
  }
  // Existing authenticated local AI CLI remains limited to its own route.
  const path = req.path.toLowerCase();
  const aiToken = req.get('x-svl-ai-token') || req.get('authorization')?.replace(/^Bearer /i, '');
  if (path.startsWith('/api/ai/runtime/') && safeToken(process.env.SVL_AI_ACCESS_TOKEN, aiToken)) return next();
  // No external agent workers are activated in native baseline.
  if (path === '/api/triad/agent-messages') return res.status(403).json({error:'External agents disabled.'});
  // The explicit machine header remains available for authorized direct local CLI
  // and internal calls; browser-originated requests cannot use it to bypass the login.
  const browser = !!origin || !!req.get('sec-fetch-site');
  if (path === '/login' && req.method === 'GET') return void login.getPage(req,res);
  if (path === '/login' && req.method === 'POST') {
    if (!req.is('application/x-www-form-urlencoded')) return void login.submit(req,res,null);
    return parseLogin(req,res,(err?:unknown)=>{login.submit(req,res,err?null:req.body);});
  }
  if (path === '/login/restart' && req.method === 'POST') return void login.restart(req,res);
  if (path === '/logout' && req.method === 'POST') return void login.logout(req,res);
  if ((!browser && safeToken(process.env.SVL_OPERATOR_TOKEN,req.get('x-svl-native-token'))) || login.authenticated(req)) {
    res.locals.nativeOperator=true;
    return next();
  }
  if (req.method==='GET' && !path.startsWith('/api/') && req.get('accept')?.includes('text/html')) {
    return void res.redirect(303,'/login');
  }
  res.status(401).json({error:'Operator authentication required.'});
}
