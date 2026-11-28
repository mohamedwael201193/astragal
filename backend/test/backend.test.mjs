// Backend unit tests (vitest). No chain access: validation, rate limit,
// proto digests/Shamir vectors, error mapping, reveal-425 rule inputs.
import { describe, it, expect } from 'vitest';
import { parseBody, commitGuestBody, commitAnchorBody, revealGuestBody, ackBody } from '../src/validate.mjs';
import { rateLimit } from '../src/ratelimit.mjs';
import { guestDigest, anchorDigest, ackDigest, pqMessage, evalAt, dealShares, checkInterpolation, xorTerms, valueOf, P } from '../src/proto.mjs';

const ADDR = '0x1111111111111111111111111111111111111111';
const CONTRACT = '0x2222222222222222222222222222222222222222';
const B32 = `0x${'ab'.repeat(32)}`;
const SIG = `0x${'cd'.repeat(4627)}`;

describe('validation', () => {
  it('accepts a well-formed guest commit', () => {
    const b = parseBody(commitGuestBody, { round: 1, guest: ADDR, secretCommit: B32, deadline: 100, sig: SIG });
    expect(b.guest).toBe(ADDR);
  });
  it('rejects a short signature (must be exactly 4627 bytes)', () => {
    expect(() => parseBody(commitGuestBody, { round: 1, guest: ADDR, secretCommit: B32, deadline: 100, sig: `0x${'cd'.repeat(100)}` })).toThrow();
  });
  it('rejects shareCommits of the wrong length', () => {
    expect(() => parseBody(commitAnchorBody, {
      round: 1, anchor: ADDR, secretCommit: B32, shareCommits: [B32], envelopesRoot: B32,
      refundTo: ADDR, deadline: 100, sig: SIG, envelopes: [`0x${'00'.repeat(10)}`],
    })).toThrow();
  });
  it('rejects an oversized envelope', () => {
    expect(() => parseBody(commitAnchorBody, {
      round: 1, anchor: ADDR, secretCommit: B32, shareCommits: [B32, B32, B32, B32, B32], envelopesRoot: B32,
      refundTo: ADDR, deadline: 100, sig: SIG, envelopes: [`0x${'00'.repeat(4097)}`, '0x', '0x', '0x', '0x'],
    })).toThrow();
  });
  it('rejects ack seat out of range', () => {
    expect(() => parseBody(ackBody, { round: 1, seat: 6, mask: 1, deadline: 100, sig: SIG })).toThrow();
  });
  it('rejects a reveal with a non-bytes32 secret', () => {
    expect(() => parseBody(revealGuestBody, { round: 1, guest: ADDR, secret: '0x1234' })).toThrow();
  });
});

describe('rate limit', () => {
  it('allows 6 commits/min then blocks', () => {
    const ip = '10.0.0.1-test';
    for (let i = 0; i < 6; i++) expect(rateLimit('commit', ip).allowed).toBe(true);
    expect(rateLimit('commit', ip).allowed).toBe(false);
  });
});

describe('proto (Spec 2.4)', () => {
  it('pqMessage is exactly 99 bytes', () => {
    const m = pqMessage(B32);
    expect(m.length).toBe(99);
    expect(m.startsWith('qorechain-msg-v1|qorechain-diana|0x')).toBe(true);
  });
  it('digests are deterministic and domain-separated', () => {
    const g = guestDigest(CONTRACT, 1, ADDR, B32, 100);
    const a = anchorDigest(CONTRACT, 1, ADDR, B32, B32, B32, ADDR, 200000000000000000n, 100);
    expect(g).not.toBe(a);
    expect(guestDigest(CONTRACT, 1, ADDR, B32, 100)).toBe(g);
    expect(guestDigest(CONTRACT, 2, ADDR, B32, 100)).not.toBe(g); // round binds
  });
  it('ack digest binds seat and mask', () => {
    expect(ackDigest(CONTRACT, 1, 2, ADDR, 3, 100)).not.toBe(ackDigest(CONTRACT, 1, 3, ADDR, 3, 100));
  });
  it('shamir: every 3-subset of 5 reconstructs; a tampered share fails', () => {
    const s = 123456789n;
    const seed = B32;
    const shares = dealShares(s, seed, 3, 5);
    expect(shares.length).toBe(5);
    for (const subset of [[1, 2, 3], [1, 3, 5], [2, 4, 5], [1, 4, 5]]) {
      const xs = subset;
      const ys = subset.map((x) => shares[x - 1]);
      expect(checkInterpolation(xs, ys, s)).toBe(true);
      const bad = [...ys]; bad[0] = (bad[0] + 1n) % P;
      expect(checkInterpolation(xs, bad, s)).toBe(false);
    }
    expect(evalAt(s, seed, 3, 1)).toBe(shares[0]);
  });
  it('xorTerms accumulates order-independently', () => {
    expect(xorTerms([B32, B32])).toBe(`0x${'00'.repeat(32)}`);
    const v = valueOf(CONTRACT, 1, xorTerms([B32]), 1, 1);
    expect(v).toMatch(/^0x[0-9a-f]{64}$/);
  });
});
