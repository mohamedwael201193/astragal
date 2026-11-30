// Shared 429 backoff. The Diana endpoints share one per-IP limit; when any background loop sees it, all of
// them stand down for a while (30 s minimum, doubling to 5 min, with jitter) instead of retrying every tick.
let until = 0;
let level = 0;
export const isRateLimit = (err) => /429|1015|rate limit|too many/i.test(String(err?.message ?? err));
export function backingOff(now = Date.now()) { return now < until; }
export function noteRateLimit(now = Date.now(), rand = Math.random) {
  const base = Math.min(30_000 * 2 ** level, 300_000);
  until = now + Math.round(base * (0.75 + rand() * 0.5));
  level = Math.min(level + 1, 4);
  return until - now;
}
export function noteSuccess() { level = 0; }
export function resetBackoff() { until = 0; level = 0; }
export function remainingMs(now = Date.now()) { return Math.max(0, until - now); }
/** Stand-down for the keepers and the anchor: honours the shared backoff but never longer than 60 s, so the
 *  ack and reveal windows (about 60 and 30 blocks) are still caught. */
export const KEEPER_STAND_DOWN_CAP_MS = 60_000;
export function keeperStandDownMs(now = Date.now()) { return Math.min(remainingMs(now), KEEPER_STAND_DOWN_CAP_MS); }
