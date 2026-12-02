import { toFunctionSelector } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLiveChain, resetLiveChainCache } from '../src/lib/rpc';

/**
 * R6-1: readLiveChain must issue its independent per-round calls with
 * BOUNDED parallelism — faster than the old fully-sequential read, but
 * never a 55-wide burst into the shared rate limit. The stub below
 * answers every eth_call from the selector + args (the same selectors
 * rpc.ts computes with viem) and tracks in-flight requests, so the test
 * proves the concurrency shape, the ascending round order, and that a
 * single failed call still rejects the whole read (the caller's
 * RECORDED-snapshot fallback depends on that).
 */

const SEL = {
  lastRound: toFunctionSelector('lastRound()'),
  status: toFunctionSelector('status(uint64)'),
  randomness: toFunctionSelector('randomness(uint64)'),
  strength: toFunctionSelector('strength(uint64)'),
  occupied: toFunctionSelector('occupiedCount(uint64)'),
  keeperOf: toFunctionSelector('keeperOf(uint64,uint8)'),
} as const;

const pad = (n: number | bigint) => BigInt(n).toString(16).padStart(64, '0');
const argWord = (data: string, i: number) => BigInt(`0x${data.slice(10 + i * 64, 10 + i * 64 + 64)}`);

function installStub(failStatusId: number | null) {
  let inFlight = 0;
  let maxInFlight = 0;
  let calls = 0;
  const stub = vi.fn(async (_url: string, init: { body: string }) => {
    calls++;
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      // A small delay makes overlapping calls observable.
      await new Promise((r) => setTimeout(r, 10));
      const { method, params } = JSON.parse(init.body) as { method: string; params: [{ data: string }] };
      if (method !== 'eth_call') throw new Error(`unexpected method ${method}`);
      const data = params[0].data;
      const sel = data.slice(0, 10);
      let result: string;
      if (sel === SEL.lastRound) {
        result = `0x${pad(3)}`;
      } else if (sel === SEL.status) {
        const id = Number(argWord(data, 0));
        if (failStatusId !== null && id === failStatusId) throw new Error('boom');
        result = `0x${pad(2)}`; // Finalized
      } else if (sel === SEL.randomness) {
        const id = Number(argWord(data, 0));
        result = `0x${'00'.repeat(31)}${id.toString(16).padStart(2, '0')}${pad(1)}`;
      } else if (sel === SEL.strength) {
        result = `0x${pad(1)}${pad(1)}`;
      } else if (sel === SEL.occupied) {
        result = `0x${pad(2)}`;
      } else if (sel === SEL.keeperOf) {
        const seat = Number(argWord(data, 1));
        result = `0x${'0'.repeat(24)}${seat.toString(16).padStart(40, '0')}`;
      } else {
        throw new Error(`unexpected selector ${sel}`);
      }
      return { ok: true, json: async () => ({ result }) };
    } finally {
      inFlight--;
    }
  });
  vi.stubGlobal('fetch', stub);
  return {
    stats: () => ({ calls, maxInFlight }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('readLiveChain (R6-1 bounded parallelism)', () => {
  beforeEach(() => resetLiveChainCache());

  it('reads 3 rounds + 2 keepers in order, with bounded parallelism', async () => {
    const { stats } = installStub(null);
    const state = await readLiveChain('0xViews', '0xRegistry');
    expect(state.lastRound).toBe(3);
    expect(state.rounds.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(state.rounds[0]).toMatchObject({ status: 2, statusName: 'Finalized', strong: 1, guests: 1, ready: true });
    expect(state.rounds[0].value).toBe(`0x${'00'.repeat(31)}01`);
    expect(state.rounds[2].value).toBe(`0x${'00'.repeat(31)}03`);
    expect(state.occupied).toBe(2);
    expect(state.keepers).toEqual([
      `0x${'0'.repeat(39)}1`,
      `0x${'0'.repeat(39)}2`,
    ]);
    // 1 lastRound + 3 rounds x 3 calls + 1 occupied + 2 keepers = 13 calls.
    expect(stats().calls).toBe(13);
    // Parallel (faster than sequential), but never more than 6 in flight.
    expect(stats().maxInFlight).toBeGreaterThan(1);
    expect(stats().maxInFlight).toBeLessThanOrEqual(6);
  });

  it('rejects the whole read when one call fails (RECORDED fallback)', async () => {
    installStub(2);
    await expect(readLiveChain('0xViews', '0xRegistry')).rejects.toThrow('boom');
  });

  it('does not re-read finished rounds on a refresh', async () => {
    const first = installStub(null);
    const a = await readLiveChain('0xViews', '0xRegistry');
    const done = a.rounds.filter((r) => r.status === 2 || r.status === 3).length;
    expect(first.stats().calls).toBe(13);
    const second = installStub(null);
    const b = await readLiveChain('0xViews', '0xRegistry');
    expect(b.rounds).toEqual(a.rounds);
    expect(second.stats().calls).toBe(13 - done * 3);
  });
});
