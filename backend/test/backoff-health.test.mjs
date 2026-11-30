import { describe, expect, it } from 'vitest';
import { backingOff, isRateLimit, noteRateLimit, noteSuccess, resetBackoff } from '../src/backoff.mjs';

describe('rate-limit backoff', () => {
  it('recognises 429 and 1015 style errors only', () => {
    expect(isRateLimit(new Error('EVM RPC HTTP 429'))).toBe(true);
    expect(isRateLimit(new Error('HTTP request failed. Status: 429'))).toBe(true);
    expect(isRateLimit(new Error('error code: 1015'))).toBe(true);
    expect(isRateLimit(new Error('execution reverted'))).toBe(false);
  });
  it('starts at least 22 s (30 s with jitter), doubles, caps near 5 min, and resets on success', () => {
    resetBackoff();
    const t0 = 1_000_000;
    const first = noteRateLimit(t0, () => 0);
    expect(first).toBe(22_500);
    expect(backingOff(t0 + 10_000)).toBe(true);
    expect(backingOff(t0 + 23_000)).toBe(false);
    const second = noteRateLimit(t0, () => 0.5);
    expect(second).toBe(60_000);
    for (let i = 0; i < 6; i++) noteRateLimit(t0, () => 1);
    expect(noteRateLimit(t0, () => 1)).toBeLessThanOrEqual(375_000);
    noteSuccess();
    expect(noteRateLimit(t0, () => 0.5)).toBe(30_000);
    resetBackoff();
  });
});

describe('health never waits on the chain', () => {
  it('answers immediately with a warming-up object when there is no snapshot yet', async () => {
    const { health } = await import('../src/health.mjs');
    const t = Date.now();
    const h = await health();
    expect(Date.now() - t).toBeLessThan(200);
    expect(h.stale).toBe(true);
    expect(h.warnings).toContain('health-warming-up');
    expect('commit' in h).toBe(true);
  });
});

describe('keeper stand-down', () => {
  it('follows the shared backoff but never exceeds 60 s', async () => {
    const { keeperStandDownMs, noteRateLimit, resetBackoff, KEEPER_STAND_DOWN_CAP_MS } = await import('../src/backoff.mjs');
    resetBackoff();
    const t0 = 5_000_000;
    expect(keeperStandDownMs(t0)).toBe(0);
    noteRateLimit(t0, () => 0.5);
    expect(keeperStandDownMs(t0)).toBe(30_000);
    for (let i = 0; i < 5; i++) noteRateLimit(t0, () => 1);
    expect(keeperStandDownMs(t0)).toBe(KEEPER_STAND_DOWN_CAP_MS);
    resetBackoff();
  });
});

describe('public open gate', () => {
  it('refuses while the worker is off, while a round is open, and inside the cooldown; allows otherwise', async () => {
    const { checkOpenAllowed } = await import('../src/opengate.mjs');
    const base = { workerUp: true, head: 1_000_000, last: 18, lastStatus: 'Closed', lastOpenBlock: 900_000, cooldownMin: 30 };
    expect(checkOpenAllowed({ ...base, workerUp: false })).toMatchObject({ ok: false, code: 'WorkerOff', status: 503 });
    expect(checkOpenAllowed({ ...base, lastStatus: 'Open' })).toMatchObject({ ok: false, code: 'RoundAlreadyOpen', status: 409 });
    expect(checkOpenAllowed({ ...base, lastOpenBlock: 999_000 })).toMatchObject({ ok: false, code: 'OpenCooldown', status: 429 });
    expect(checkOpenAllowed(base)).toEqual({ ok: true });
    expect(checkOpenAllowed({ ...base, last: 0, lastStatus: null, lastOpenBlock: 0 })).toEqual({ ok: true });
  });
});

describe('/api/open in-flight lock', () => {
  it('concurrent acquire returns false; a rejected caller does not release', async () => {
    const { acquireOpen, releaseOpen } = await import('../src/opengate.mjs');
    expect(acquireOpen()).toBe(true);   // A owns it
    expect(acquireOpen()).toBe(false);  // B rejected, owns nothing, must not release
    expect(acquireOpen()).toBe(false);  // C still rejected while A holds it
    releaseOpen();                      // A done
    expect(acquireOpen()).toBe(true);
    releaseOpen();
  });
  it('server only releases when it owns the lock', async () => {
    const { readFile } = await import('node:fs/promises');
    const src = await readFile(new URL('../src/server.mjs', import.meta.url), 'utf8');
    expect(src).toContain('finally { if (openMine) releaseOpen(); }');
    expect(src.indexOf('acquireOpen()')).toBeLessThan(src.indexOf('openMine = true;'));
  });
});
