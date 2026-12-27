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

export function normalizeClientIp(raw: string | undefined | null): string {
  const cleaned = (raw || '').trim();
  if (!cleaned) return 'unknown';
  const withoutMappedPrefix = cleaned.startsWith('::ffff:') ? cleaned.slice(7) : cleaned;
  return withoutMappedPrefix.slice(0, 64) || 'unknown';
}

export function getClientIp(req: Request): string {
  // Prefer Express's trust-proxy resolved `req.ip` over raw X-Forwarded-For to prevent client IP spoofing
  return normalizeClientIp(req.ip || req.socket?.remoteAddress);
}

// Only explicitly configured proxy networks may supply forwarding headers.
export function resolveTrustProxy(value?: string): string | false {
  const setting = value?.trim();
  if (!setting || setting === 'false' || setting === '0') return false;
  return setting;
}

export function getUpgradeClientIp(
  headers: Record<string, string | string[] | undefined>,
  remoteAddress: string | undefined,
  trustPeer: (ip: string, index: number) => boolean = () => false,
): string {
  const forwarded = headers['x-forwarded-for'];
  if (!remoteAddress || !forwarded) return normalizeClientIp(remoteAddress);
  const hops = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded).split(',');
  let address = remoteAddress;
  for (let i = 0; i < hops.length && trustPeer(address, i); i++) {
    const next = hops[hops.length - 1 - i].trim();
    if (!next) break;
    address = next;
  }
  return normalizeClientIp(address);
}

export function isStrictJsonContentType(contentTypeHeader: string | undefined): boolean {
  if (!contentTypeHeader || typeof contentTypeHeader !== 'string') return false;
  const mime = contentTypeHeader.split(';')[0].trim().toLowerCase();
  return mime === 'application/json' || mime.endsWith('+json');
}

export function buildContentSecurityPolicy(isProd: boolean): string {
  const scriptSrc = isProd
    ? "'self'"
    : "'self' 'unsafe-inline' 'unsafe-eval'";
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob:",
    "connect-src 'self' ws: wss:",
    "frame-src 'none'",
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
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}
