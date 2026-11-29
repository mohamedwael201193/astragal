import { describe, expect, it } from 'vitest';
import { guestDigestOf, identityOf, pqcKeyStatus, readLatestRound, secretCommitOf } from '../src/lib/guest';

/**
 * Opt-in live checks against Diana (chain 9800). Run with LIVE=1:
 *   LIVE=1 npx vitest run test/guest-live.test.ts
 *
 * These prove the two facts the flow depends on and cannot prove offline:
 * the locally computed guest digest equals Views.digestGuest on the deployed
 * contract, and the key registry precompile answers for a registered key.
 */
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const REGISTERED_GUEST = '0x463D25991dc1c4191a5EC8e93C87516FB1367F16'; // house guest, PoP-proven on LIVE

describe.skipIf(!process.env.LIVE)('live chain reads', () => {
  it('local digest equals Views.digestGuest on the deployed contract', async () => {
    const id = await identityOf(PHRASE);
    const round = 26;
    const secretCommit = secretCommitOf(round, id.evm, 987654321n);
    const deadline = 1_098_229_000n;
    const local = guestDigestOf(round, id.evm, secretCommit, deadline);
    const { digestGuest } = await import('../src/lib/guest');
    const chain = await digestGuest(round, id.evm, secretCommit, deadline);
    expect(chain).toBe(local);
  });

  it('the registry reports the house guest as registered with possession proven', async () => {
    const s = await pqcKeyStatus(REGISTERED_GUEST as `0x${string}`);
    expect(s.registered).toBe(true);
    expect(s.possessionProven).toBe(true);
    expect(s.pkLen).toBe(2592);
  });

  it('the backend serves a live round snapshot', async () => {
    const r = await readLatestRound();
    expect(r).not.toBeNull();
    expect(r!.round).toBeGreaterThan(0);
    expect(r!.commitEnd).toBeGreaterThan(r!.openBlock);
  });
});
