import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const safeToken = (expected: string | undefined, candidate: string | undefined): boolean => {
  const a = Buffer.from(expected || '', 'utf8');
  const b = Buffer.from(candidate || '', 'utf8');
  return a.length >= 32 && a.length <= 512 && a.length === b.length && timingSafeEqual(a, b);
};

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
  // Browser's Basic prompt preserves the original client and SSE without a new GUI.
  const auth = req.get('authorization') || '';
  const encoded = /^Basic ([A-Za-z0-9+/=]{1,2048})$/.exec(auth)?.[1];
  let supplied = req.get('x-svl-native-token') || '';
  if (encoded) {
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    if (decoded.startsWith('bastilla:')) supplied = decoded.slice(9);
  }
  if (!safeToken(process.env.SVL_OPERATOR_TOKEN, supplied)) {
    res.set('WWW-Authenticate', 'Basic realm="Bastilla OS", charset="UTF-8"');
    return res.status(401).set('Cache-Control', 'no-store').json({error:'Operator authentication required.'});
  }
  res.locals.nativeOperator = true;
  next();
}
