// Per-IP rate limits (Spec 6.2). In-memory unless Upstash is configured.
// Friction, not a security boundary. Limits:
// commit 6/min, reveal 12/min, ack/share 30/min, open/finalize/settle 6/min,
// sponsor 3/day (SPONSOR_PER_IP_PER_DAY overrides it), reads 120/min, proxy 300/min.
const buckets = new Map(); // key -> { count, resetAt }

export const LIMITS = {
  commit: { n: 6, windowMs: 60_000 },
  reveal: { n: 12, windowMs: 60_000 },
  ack: { n: 30, windowMs: 60_000 },
  driver: { n: 6, windowMs: 60_000 },
  sponsor: { n: Math.max(1, Number.parseInt(process.env.SPONSOR_PER_IP_PER_DAY ?? '', 10) || 3), windowMs: 86_400_000 },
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
  return { allowed: b.count <= n, remaining: Math.max(0, n - b.count), resetAt: b.resetAt, limit: n, windowMs };
}

export function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string') return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress ?? 'unknown';
}

/** A short, plain sentence for a 429: what the limit is and when it resets. */
export function limitMessage(kind, r, now = Date.now()) {
  const secs = Math.max(1, Math.ceil((r.resetAt - now) / 1000));
  const totalMin = Math.round(secs / 60);
  const wait = secs >= 3600 ? `${Math.floor(totalMin / 60)} h${totalMin % 60 ? ` ${totalMin % 60} min` : ''}` : secs >= 120 ? `${Math.round(secs / 60)} min` : `${secs} s`;
  if (kind === 'sponsor') {
    const at = new Date(r.resetAt).toISOString().slice(11, 16);
    return `Sponsored funding is limited to ${r.limit} registrations per IP address per day, and this address has used them. The count resets at ${at} UTC (in about ${wait}). You can wait, register from another network, or send a little QOR to your own key and register without the sponsor.`;
  }
  return `Too many ${kind} requests from this address (limit ${r.limit} per ${r.windowMs >= 3_600_000 ? 'day' : 'minute'}). Try again in ${wait}.`;
}
