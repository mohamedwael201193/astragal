import { describe, expect, it } from 'vitest';
import {
  CHAIN_ID,
  FIELD_PRIME,
  guestDigestOf,
  identityOf,
  pqMessage,
  guestCommitRelayBody,
  runLocalLabRound,
  secretCommitOf,
  signDigest,
  verifyDigest,
} from '../src/lib/guest';

/**
 * The visitor flow's cryptography, checked without a chain:
 * the derivation is deterministic, the ML-DSA-87 signature verifies over the
 * exact 99-byte message the chain verifies, and the local LAB round's value
 * equals its own recomputation. The on-chain half (digestGuest, commitGuest,
 * revealGuest) is exercised in e2e/add-flow.spec.ts against Diana.
 */
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('key derivation', () => {
  it('derives one account from a phrase, deterministically', async () => {
    const a = await identityOf(PHRASE);
    const b = await identityOf(PHRASE);
    expect(a.evm).toBe(b.evm);
    expect(a.qor1).toBe(b.qor1);
    expect(a.evm).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(a.qor1).toMatch(/^qor1[0-9a-z]+$/);
    expect(a.pqcPublicKey.length).toBe(2592);
    expect(a.pqcSecretKey.length).toBe(4896);
  });

  it('gives different accounts for different phrases', async () => {
    const other = await identityOf(
      'legal winner thank year wave sausage worth useful legal winner thank yellow',
    );
    const base = await identityOf(PHRASE);
    expect(other.evm).not.toBe(base.evm);
  });
});

describe('the signed message', () => {
  it('is the 99-byte qorechain-msg-v1 string over the lower-cased digest', () => {
    const digest = `0x${'AB'.repeat(32)}` as const;
    const msg = pqMessage(digest);
    expect(msg.length).toBe(99);
    expect(new TextDecoder().decode(msg)).toBe(
      `qorechain-msg-v1|qorechain-diana|0x${'ab'.repeat(32)}`,
    );
  });

  it('signs to 4,627 bytes and verifies; a different digest does not', async () => {
    const id = await identityOf(PHRASE);
    const digest = `0x${'11'.repeat(32)}` as const;
    const sig = await signDigest(id.pqcSecretKey, digest);
    expect((sig.length - 2) / 2).toBe(4627);
    expect(await verifyDigest(id.pqcPublicKey, digest, sig)).toBe(true);
    expect(await verifyDigest(id.pqcPublicKey, `0x${'12'.repeat(32)}` as const, sig)).toBe(false);
  });
});

describe('commitments', () => {
  it('binds the secret to round, guest and chain', async () => {
    const id = await identityOf(PHRASE);
    const secret = 123456789n;
    const c1 = secretCommitOf(7, id.evm, secret);
    expect(c1).toMatch(/^0x[0-9a-f]{64}$/);
    expect(secretCommitOf(7, id.evm, secret)).toBe(c1);
    expect(secretCommitOf(8, id.evm, secret)).not.toBe(c1);
    expect(secretCommitOf(7, id.evm, secret + 1n)).not.toBe(c1);
    expect(CHAIN_ID).toBe(9800);
  });

  it('computes the guest digest locally in the shape the contract uses', async () => {
    const id = await identityOf(PHRASE);
    const commit = secretCommitOf(3, id.evm, 42n);
    const digest = guestDigestOf(3, id.evm, commit, 1000n);
    expect(digest).toMatch(/^0x[0-9a-f]{64}$/);
    // deadline is part of the digest, so a different deadline is a different digest
    expect(guestDigestOf(3, id.evm, commit, 1001n)).not.toBe(digest);
  });
});

describe('LAB round (local, real crypto)', () => {
  it('accumulates the terms and recomputes the same value', async () => {
    const id = await identityOf(PHRASE);
    const lab = await runLocalLabRound(id);
    expect(lab.participants).toHaveLength(3);
    expect(lab.value).toMatch(/^0x[0-9a-f]{64}$/);
    expect(lab.recomputed).toBe(lab.value);
    expect(lab.signatureOk).toBe(true);
    // the accumulator is exactly the XOR of the three terms
    const xor = lab.participants.reduce((acc, p) => acc ^ BigInt(p.term), 0n);
    expect(lab.acc).toBe(`0x${xor.toString(16).padStart(64, '0')}`);
    // every secret is a field element and every commit differs
    const commits = new Set(lab.participants.map((p) => p.secretCommit));
    expect(commits.size).toBe(3);
    for (const p of lab.participants) expect(BigInt(p.secret) < FIELD_PRIME).toBe(true);
  });
});

describe('the commit relay body', () => {
  it('carries the commitment and the signature, never the secret preimage', () => {
    const body = guestCommitRelayBody({
      round: 86,
      guest: '0xd9463df789fdfdfb22ea4cc2188288443ccfd93a',
      secretCommit: `0x${'ab'.repeat(32)}`,
      deadline: 11122800,
      sig: `0x${'cd'.repeat(4627)}`,
    });
    expect(Object.keys(body).sort()).toEqual(['deadline', 'guest', 'round', 'secretCommit', 'sig']);
    expect(body).not.toHaveProperty('secret');
    expect(JSON.stringify(body)).not.toMatch(/secret":/);
    expect(body.secretCommit).toBe(`0x${'ab'.repeat(32)}`);
  });
});
