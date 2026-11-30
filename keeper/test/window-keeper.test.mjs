// Window keeper tests. The decision function is pure; pickSigner's PQ choice is
// the one thing that silently breaks hybrid signing, so it is covered against
// both registered-key shapes without touching the network.
import { describe, expect, it } from 'vitest';
import { generatePqcKeypair, unifiedAccountFromSeed } from '@qorechain/sdk';
import { pickSigner, registeredPqcPublicKey, shouldRenew, startWindowKeeper } from '../window-keeper.mjs';

const hex = (u) => `0x${Buffer.from(u).toString('hex')}`;
const secret = {
  secp: '0x' + '11'.repeat(32),
  pqcSecret: '22'.repeat(32),
  kemSeed: '33'.repeat(32),
};

describe('shouldRenew', () => {
  it('renews a dead or missing window', () => {
    expect(shouldRenew({ live: false, remainingBlocks: 9000, remainingTxs: 200 })).toBe(true);
    expect(shouldRenew({ live: true, remainingBlocks: 0, remainingTxs: 200 })).toBe(true);
    expect(shouldRenew(null)).toBe(true);
  });

  it('renews when blocks or txs run low, and leaves a healthy window alone', () => {
    expect(shouldRenew({ live: true, remainingBlocks: 2999, remainingTxs: 200 }, { belowBlocks: 3000 })).toBe(true);
    expect(shouldRenew({ live: true, remainingBlocks: 9000, remainingTxs: 39 }, { belowTxs: 40 })).toBe(true);
    expect(shouldRenew({ live: true, remainingBlocks: 17239, remainingTxs: 200 }, { belowBlocks: 3000, belowTxs: 40 })).toBe(false);
  });
});

describe('pickSigner', () => {
  const seed = Uint8Array.from(Buffer.from(secret.pqcSecret, 'hex'));
  const secp = Uint8Array.from(Buffer.from(secret.secp.replace(/^0x/, ''), 'hex'));
  const unified = unifiedAccountFromSeed(secp, { pqcSecret: seed });
  const keygen = generatePqcKeypair(seed);

  it('signs with mldsa87.keygen when that is the key registered on chain', async () => {
    const fakeRest = async () => ({ ok: true, json: async () => ({ found: true, account: { public_key: Buffer.from(keygen.publicKey).toString('base64') } }) });
    const { account, matched, qor1 } = await pickSigner(secret, 'https://example.invalid', fakeRest);
    expect(matched).toBe('keygen');
    expect(qor1).toBe(unified.cosmos);
    expect(Buffer.from(account.pqc.publicKey).equals(Buffer.from(keygen.publicKey))).toBe(true);
  });

  it('signs with the unified key when that is the key registered on chain', async () => {
    const fakeRest = async () => ({ ok: true, json: async () => ({ found: true, account: { public_key: Buffer.from(unified.pqc.publicKey).toString('base64') } }) });
    const { matched } = await pickSigner(secret, 'https://example.invalid', fakeRest);
    expect(matched).toBe('unified');
  });

  it('refuses to sign when neither candidate matches the registered key', async () => {
    const other = generatePqcKeypair(Uint8Array.from(Buffer.from('44'.repeat(32), 'hex')));
    const fakeRest = async () => ({ ok: true, json: async () => ({ found: true, account: { public_key: Buffer.from(other.publicKey).toString('base64') } }) });
    await expect(pickSigner(secret, 'https://example.invalid', fakeRest)).rejects.toThrow(/registered a PQ key that neither candidate reproduces/);
  });

  it('refuses when the account has no registered PQ key', async () => {
    const fakeRest = async () => ({ ok: true, json: async () => ({ found: false, account: {} }) });
    await expect(pickSigner(secret, 'https://example.invalid', fakeRest)).rejects.toThrow(/no PQ key registered/);
  });
});

describe('registeredPqcPublicKey', () => {
  it('separates a failed lookup from an account that has no key', async () => {
    const notFound = async () => ({ ok: true, json: async () => ({ found: false, account: {} }) });
    expect(await registeredPqcPublicKey('qor1x', 'https://example.invalid', notFound)).toEqual({ ok: false, reason: 'not-found' });
    const broken = async () => { throw new Error('socket hang up'); };
    const r = await registeredPqcPublicKey('qor1x', 'https://example.invalid', broken);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('fetch');
    expect(r.detail).toMatch(/socket hang up/);
  });
});

describe('startWindowKeeper', () => {
  const secrets = { k1: { secp: '0x' + '11'.repeat(32), pqcSecret: '22'.repeat(32), kemSeed: '33'.repeat(32) } };

  it('never renews while a round is open', async () => {
    const calls = [];
    const logs = [];
    startWindowKeeper(secrets, {
      log: (o) => logs.push(o),
      roundIsOpen: async () => true,
      renew: async () => { calls.push(1); return { renewed: true }; },
      everyMs: 1e9,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.length).toBe(0);
    expect(logs.some((l) => l.event === 'deferred')).toBe(true);
  });

  it('bounds the open-round deferral so the windows cannot starve', async () => {
    const calls = [];
    const logs = [];
    startWindowKeeper(secrets, {
      log: (o) => logs.push(o),
      roundIsOpen: async () => true,
      renew: async () => { calls.push(1); return { renewed: true, qor1: 'qor1x', txHash: '0xdead' }; },
      everyMs: 10,
      deferCap: 2,
    });
    await new Promise((r) => setTimeout(r, 120));
    expect(logs.filter((l) => l.event === 'deferred').length).toBeGreaterThanOrEqual(2);
    expect(logs.some((l) => l.event === 'renewing-after-defer-cap')).toBe(true);
    expect(calls.length).toBeGreaterThan(0);
  });

  it('treats an unreadable round state as a hold, not as "no round is open"', async () => {
    const calls = [];
    const logs = [];
    startWindowKeeper(secrets, {
      log: (o) => logs.push(o),
      roundIsOpen: async () => { throw new Error('rpc 429'); },
      renew: async () => { calls.push(1); return { renewed: true, qor1: 'qor1x', txHash: '0xdead' }; },
      everyMs: 10,
      deferCap: 2,
    });
    await new Promise((r) => setTimeout(r, 120));
    const held = logs.filter((l) => l.event === 'deferred-unreadable');
    expect(held.length).toBeGreaterThanOrEqual(2);
    expect(held[0].msg).toMatch(/rpc 429/);
    expect(calls.length).toBeGreaterThan(0);
  });

  it('renews when no round is open', async () => {
    const calls = [];
    const logs = [];
    startWindowKeeper(secrets, {
      log: (o) => logs.push(o),
      roundIsOpen: async () => false,
      renew: async () => { calls.push(1); return { renewed: true, qor1: 'qor1x', txHash: '0xdead' }; },
      everyMs: 1e9,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.length).toBe(1);
    expect(logs.some((l) => l.event === 'renewed')).toBe(true);
  });
});
