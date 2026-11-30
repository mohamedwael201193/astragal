import { describe, it, expect } from 'vitest';
import { validateSecrets, backoffMs, isStale, staleRounds, NAMES } from '../src/worker.mjs';

const good = () => {
  const o = {};
  for (const n of NAMES) o[n] = { secp: '0x' + 'ab'.repeat(32), pqcSecret: 'cd'.repeat(32), kemSeed: 'ef'.repeat(32) };
  return JSON.stringify(o);
};

describe('worker secrets validation', () => {
  it('accepts the expected shape', () => expect(validateSecrets(good()).ok).toBe(true));
  it('rejects non-JSON without echoing it', () => {
    const r = validateSecrets('0xSUPERSECRET not json');
    expect(r.ok).toBe(false);
    expect(r.reason).not.toContain('SUPERSECRET');
  });
  it('rejects a malformed entry without echoing its value', () => {
    const j = JSON.parse(good());
    j.k3.secp = '0xSUPERSECRETbad';
    const r = validateSecrets(JSON.stringify(j));
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('k3');
    expect(r.reason).not.toContain('SUPERSECRET');
  });
  it('requires all five entries', () => {
    const j = JSON.parse(good()); delete j.anchor;
    expect(validateSecrets(JSON.stringify(j)).ok).toBe(false);
  });
});

describe('worker helpers', () => {
  it('backs off from 5 s to a 60 s ceiling', () => {
    expect(backoffMs(1)).toBe(5000);
    expect(backoffMs(3)).toBe(20000);
    expect(backoffMs(20)).toBe(60000);
  });
  it('flags only Open rounds well past reconEnd as stale', () => {
    expect(isStale(1, 1100, 1000)).toBe(true);
    expect(isStale(1, 1010, 1000)).toBe(false);
    expect(isStale(2, 5000, 1000)).toBe(false);
    expect(isStale(3, 5000, 1000)).toBe(false);
  });
});

describe('stale round window scan', () => {
  it('picks exactly the five stale Open rounds, not the Finalized one', () => {
    const recon = 1000;
    const rounds = [5, 7, 11, 14, 15].map((round) => ({ round, status: 1, reconEnd: recon }));
    rounds.push({ round: 16, status: 2, reconEnd: recon });
    rounds.push({ round: 3, status: 2, reconEnd: recon });
    expect(staleRounds(rounds, 5000)).toEqual([5, 7, 11, 14, 15]);
  });
  it('skips Open rounds that are still inside the grace window', () => {
    expect(staleRounds([{ round: 9, status: 1, reconEnd: 1000 }], 1010)).toEqual([]);
  });
});
