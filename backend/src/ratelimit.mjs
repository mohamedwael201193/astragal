// Per-IP rate limits (Spec 6.2). In-memory unless Upstash is configured.
// Friction, not a security boundary. Limits:
// commit 6/min, reveal 12/min, ack/share 30/min, open/finalize/settle 6/min,
// sponsor 3/day, reads 120/min, proxy 300/min.
const buckets = new Map(); // key -> { count, resetAt }

export const LIMITS = {
  commit: { n: 6, windowMs: 60_000 },
  reveal: { n: 12, windowMs: 60_000 },
  ack: { n: 30, windowMs: 60_000 },
  driver: { n: 6, windowMs: 60_000 },
  sponsor: { n: 3, windowMs: 86_400_000 },
  read: { n: 120, windowMs: 60_000 },
  proxy: { n: 300, windowMs: 60_000 },
};

export function rateLimit(kind, ip) {
  const { n, windowMs } = LIMITS[kind] ?? LIMITS.read;
  const now = Date.now();
  const key = `${kind}:${ip}`;
  let b = buckets.get(key);
  if (!b || now >= b.resetAt) {
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(key, b);
  }
  b.count += 1;
  return { allowed: b.count <= n, remaining: Math.max(0, n - b.count), resetAt: b.resetAt };
}

export function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string') return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress ?? 'unknown';
}
