// toQor1 bech32 fix (2026-11-29). Expected values come from
// @qorechain/sdk evmToQor (independent oracle), NOT from the code under
// test. The pre-fix code omitted the low hrp parts and produced a wrong
// checksum (chain 400: "invalid checksum (expected 6frcus got vvznpc)").
import { describe, it, expect } from 'vitest';
import { toQor1 } from '../lib/chain.mjs';

const VECTORS = [
  ['0x8ab5CE4fcd45cC69FEe31Ea6E9e6222C1e18bBDd', 'qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus'],
  ['0xd800512a7a9437d5645102310f84c5d6a4c09a74', 'qor1mqq9z2n6jsma2ez3qgcslpx966jvpxn5mge90j'],
  ['0x0000000000000000000000000000000000000000', 'qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq8ghujl'],
  ['0xffffffffffffffffffffffffffffffffffffffff', 'qor1lllllllllllllllllllllllllllllllltekn44'],
  ['0x1111111111111111111111111111111111111111', 'qor1zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg34kqp8d'],
];

describe('toQor1', () => {
  it('matches the SDK oracle on all vectors', () => {
    for (const [addr, want] of VECTORS) expect(toQor1(addr)).toBe(want);
  });
  it('is a valid bech32 address the chain accepts (round-trip via SDK)', async () => {
    const { isValidBech32, evmToQor } = await import('@qorechain/sdk');
    for (const [addr] of VECTORS) {
      expect(isValidBech32(toQor1(addr), 'qor')).toBe(true);
      expect(evmToQor(addr)).toBe(toQor1(addr));
    }
  });
});
