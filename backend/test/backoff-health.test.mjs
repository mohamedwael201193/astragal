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
