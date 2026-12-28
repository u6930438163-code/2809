import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxKeys: number;
  private checkOps = 0;

  constructor(options: { windowMs: number; maxRequests: number; maxKeys?: number }) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
    this.maxKeys = options.maxKeys ?? 2000;
  }

  private pruneExpired(cutoff: number): void {
    for (const [k, timestamps] of this.hits.entries()) {
      if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
        this.hits.delete(k);
      }
    }
  }

  public check(key: string, nowMs = Date.now()): RateLimitResult {
    const cutoff = nowMs - this.windowMs;
    this.checkOps += 1;
    if (this.checkOps % 100 === 0 || this.hits.size >= Math.floor(this.maxKeys * 0.75)) {
      this.pruneExpired(cutoff);
    }

    const existing = this.hits.get(key);
    const recent = existing ? existing.filter((ts) => ts > cutoff) : [];

    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      const oldest = recent[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }

    recent.push(nowMs);
    if (!this.hits.has(key) && this.hits.size >= this.maxKeys) {
      // Evict oldest key to keep memory strictly bounded
      const firstKey = this.hits.keys().next().value;
      if (firstKey !== undefined) {
        this.hits.delete(firstKey);
      }
    }
    this.hits.set(key, recent);

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - recent.length),
      retryAfterSeconds: 0,
    };
  }

  public clear(): void {
    this.hits.clear();
  }
}

export function isPrivateProxyIp(ip: string): boolean {
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip)) return true;
  return false;
}

export function resolveTrustProxy(raw?: string): string | number | boolean {
  const val = (raw ?? '').trim();
  if (!val) return 'loopback, linklocal, uniquelocal';
  if (val === 'false' || val === '0') return false;
  if (/^[1-5]$/.test(val)) return Number(val);
  return val;
}

export function normalizeClientIp(raw: string | undefined | null): string {
  const cleaned = (raw || '').trim();
  if (!cleaned) return 'unknown';
  const withoutMappedPrefix = cleaned.startsWith('::ffff:') ? cleaned.slice(7) : cleaned;
  return isIP(withoutMappedPrefix) ? withoutMappedPrefix : 'unknown';
}

export function getClientIp(req: Request): string {
  // Prefer Express's trust-proxy resolved `req.ip` over raw X-Forwarded-For to prevent client IP spoofing
  return normalizeClientIp(req.ip || req.socket?.remoteAddress);
}

export function getUpgradeClientIp(headers: Record<string, string | string[] | undefined>, remoteAddress?: string): string {
  const remoteNorm = normalizeClientIp(remoteAddress);
  const rawFwd = headers['x-forwarded-for'];
  const fwdStr = Array.isArray(rawFwd) ? rawFwd[rawFwd.length - 1] : rawFwd;
  // Only inspect the rightmost proxy-appended hop when the TCP peer is loopback or RFC 1918 / ULA reverse proxy
  if (typeof fwdStr === 'string' && fwdStr.trim() && isPrivateProxyIp(remoteNorm)) {
    const hops = fwdStr.split(',').map((h) => h.trim()).filter(Boolean);
    for (let i = hops.length - 1; i >= 0; i -= 1) {
      const candidate = normalizeClientIp(hops[i]);
      if (candidate !== 'unknown') return candidate;
    }
  }
  return remoteNorm;
}

export function isStrictJsonContentType(contentTypeHeader: string | undefined): boolean {
  if (!contentTypeHeader || typeof contentTypeHeader !== 'string') return false;
  const mime = contentTypeHeader.split(';')[0].trim().toLowerCase();
  return mime === 'application/json' || mime.endsWith('+json');
}

export function buildContentSecurityPolicy(isProd: boolean): string {
  const scriptSrc = isProd
    ? "'self' https://apis.google.com"
    : "'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com";
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://lh3.googleusercontent.com https://www.google.com",
    "connect-src 'self' ws: wss: https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://firebase.googleapis.com https://firebaseinstallations.googleapis.com",
    "frame-src https://gen-lang-client-0695096289.firebaseapp.com https://accounts.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "worker-src 'self' blob:",
  ].join('; ');
}

export function createSecurityHeadersMiddleware(isProd: boolean) {
  const csp = buildContentSecurityPolicy(isProd);
  return (req: Request, res: Response, next: NextFunction): void => {
    res.removeHeader('X-Powered-By');
    res.removeHeader('Server');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet, noimageindex');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()'
    );
    res.setHeader('Content-Security-Policy', csp);

    if (isProd && req.secure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    if (req.path.startsWith('/api/')) {
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  };
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\\\u0000-\u001f\u007f]/.test(trimmed)) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

export function redactConfiguredSecrets(text: string, env: NodeJS.ProcessEnv = process.env): string {
  let out = text;
  for (const [name, value] of Object.entries(env)) {
    if (/(?:TOKEN|KEY|SECRET|PASSWORD|CREDENTIAL|ACCOUNT_ID)/i.test(name) && value && value.length >= 8) {
      out = out.split(value).join('[REDACTED]');
    }
  }
  return out
    .replace(/\b(?:ghp_|github_pat_|AIza|sk-)[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, 'Bearer [REDACTED]');
}

