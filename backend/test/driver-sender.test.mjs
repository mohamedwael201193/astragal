// Driver sender selection: the relayer is preferred while its window is live;
// when it is not, the driver falls back to a keeper's own EVM account. These are
// the branches that decide whether a round can still be driven at all, so they
// are covered without touching the network. The refusal rules matter as much as
// the choice: an `ack` from a keeper would skip the chain's ML-DSA check.
import { beforeEach, describe, expect, it } from 'vitest';
import { chooseDriverSender, driverRefusal, setFallbackTargets } from '../src/relayer.mjs';

const CORE = '0x30bc333b19ad70d485ed7526443b0fb530980e37';
const REGISTRY = '0x3eff1e73cd3982ec38fb7bf3de8b8e6346d206cc';
const RAFFLE = '0x67e79f32f152fccd674ad7f9a99110019e3a47c8';

describe('chooseDriverSender', () => {
  it('prefers the relayer while its window is live', () => {
    expect(chooseDriverSender(true, [{ name: 'k1', live: true, remainingBlocks: 200, remainingTxs: 200 }])).toEqual({ kind: 'relayer', name: 'relayer' });
  });

  it('falls back to the first keeper whose window is live', () => {
    const lives = [
      { name: 'k1', live: false, remainingBlocks: 0, remainingTxs: 0 },
      { name: 'k2', live: true, remainingBlocks: 9000, remainingTxs: 200 },
      { name: 'k3', live: true, remainingBlocks: 9000, remainingTxs: 200 },
    ];
    expect(chooseDriverSender(false, lives)).toEqual({ kind: 'keeper', name: 'k2' });
  });

  it('skips a keeper whose window is live but out of transactions', () => {
    const lives = [
      { name: 'k1', live: true, remainingBlocks: 9000, remainingTxs: 0 },
      { name: 'k2', live: true, remainingBlocks: 9000, remainingTxs: 5 },
    ];
    expect(chooseDriverSender(false, lives)).toEqual({ kind: 'keeper', name: 'k2' });
  });

  it('skips a keeper whose window is live but out of blocks', () => {
    const lives = [
      { name: 'k1', live: true, remainingBlocks: 0, remainingTxs: 200 },
      { name: 'k2', live: true, remainingBlocks: 9000, remainingTxs: 200 },
    ];
    expect(chooseDriverSender(false, lives)).toEqual({ kind: 'keeper', name: 'k2' });
  });

  it('returns null when nothing can send (the driver must not guess)', () => {
    expect(chooseDriverSender(false, [{ name: 'k1', live: false, remainingBlocks: 0, remainingTxs: 0 }])).toBe(null);
    expect(chooseDriverSender(false, [])).toBe(null);
  });
});

describe('driverRefusal', () => {
  beforeEach(() => setFallbackTargets([CORE, REGISTRY]));

  it('never lets a keeper send a relayer-only call', () => {
    const r = driverRefusal('keeper', false, CORE);
    expect(r.code).toBe('RelayerWindowUnavailable');
    expect(r.message).toMatch(/relayer-only/);
  });

  it('refuses a target the keeper windows do not admit', () => {
    expect(driverRefusal('keeper', true, CORE)).toBe(null);
    expect(driverRefusal('keeper', true, REGISTRY.toLowerCase())).toBe(null);
    const r = driverRefusal('keeper', true, RAFFLE);
    expect(r.code).toBe('RelayerWindowUnavailable');
    expect(r.message).toMatch(/do not admit/);
  });

  it('refuses every target while no allow-list is set', () => {
    setFallbackTargets([]);
    expect(driverRefusal('keeper', true, CORE).code).toBe('RelayerWindowUnavailable');
  });

  it('never refuses the relayer', () => {
    expect(driverRefusal('relayer', false, RAFFLE)).toBe(null);
    expect(driverRefusal('relayer', true, RAFFLE)).toBe(null);
  });
});
