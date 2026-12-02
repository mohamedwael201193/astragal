import { describe, expect, it } from 'vitest';
import { encodeMsgSend, qorexCanSign, readShield } from '../src/lib/qorex';

describe('qorex helpers', () => {
  it('encodes MsgSend as from, to, then one Coin', () => {
    const b = encodeMsgSend('qor1a', 'qor1b', '1', 'uqor');
    const txt = new TextDecoder().decode(b);
    expect(b[0]).toBe(0x0a); // field 1, length-delimited
    expect(txt).toContain('qor1a');
    expect(txt).toContain('qor1b');
    expect(txt).toContain('uqor');
    // the Coin is field 3: tag 0x1a, then denom(1) and amount(2)
    const i = b.indexOf(0x1a, 2 + 5 + 2 + 5);
    expect(b.slice(i + 2)).toEqual(new Uint8Array([0x0a, 4, ...new TextEncoder().encode('uqor'), 0x12, 1, 0x31]));
  });

  it('reads only the word shielded as the hybrid signature', () => {
    expect(readShield('shielded').kind).toBe('hybrid');
    expect(readShield('downgraded').kind).toBe('not-hybrid');
    expect(readShield('classical').kind).toBe('not-hybrid');
    expect(readShield(undefined).kind).toBe('unreported');
    expect(readShield('').kind).toBe('unreported');
  });

  it('detects signing by capability or by the method itself', () => {
    const base = { enable: async () => undefined };
    expect(qorexCanSign(undefined)).toBe(false);
    expect(qorexCanSign({ ...base, capabilities: ['signAndBroadcast'], signAndBroadcast: async () => ({}) })).toBe(true);
    expect(qorexCanSign({ ...base, signAndBroadcast: async () => ({}) })).toBe(true);
    expect(qorexCanSign({ ...base } as never)).toBe(false);
  });
});

import { qor1ToEvm, qorexSignData,
  qorexSignDigest, MLDSA87_SIG_BYTES } from '../src/lib/qorex';

describe('QoreX joins a round with its own key', () => {
  it('maps qor1 to the same 20 bytes as 0x (the QoreX test wallet, read on chain)', () => {
    expect(qor1ToEvm('qor1m9rrmauflh7lkgh2fnpp3q5ggs7vlkf6xz76j6')).toBe('0xd9463df789fdfdfb22ea4cc2188288443ccfd93a');
    expect(() => qor1ToEvm('cosmos1abc')).toThrow();
  });
  it('asks QoreX to sign exactly 0x + the lowercase digest and returns the ML-DSA-87 layer', async () => {
    let seen: unknown[] = [];
    const sig = new Uint8Array(MLDSA87_SIG_BYTES).fill(7);
    const native = {
      enable: async () => undefined,
      signAndBroadcast: async () => ({}),
      signArbitrary: async (...a: unknown[]) => {
        seen = a;
        return { signatureType: 'ml-dsa-87-hybrid', pq: { algorithmId: 1, signature: btoa(String.fromCharCode(...sig)) } };
      },
    };
    const digest = `0x${'AB'.repeat(32)}` as `0x${string}`;
    const out = await qorexSignDigest(native, 'qor1x', digest);
    expect(seen).toEqual(['qorechain-diana', 'qor1x', `0x${'ab'.repeat(32)}`]);
    expect(('qorechain-msg-v1|qorechain-diana|' + (seen[2] as string)).length).toBe(99);
    expect((out.length - 2) / 2).toBe(MLDSA87_SIG_BYTES);
  });
  it('refuses a reply without the post-quantum layer', async () => {
    const native = { enable: async () => undefined, signAndBroadcast: async () => ({}), signArbitrary: async () => ({ signature: 'abc' }) };
    await expect(qorexSignDigest(native, 'qor1x', `0x${'00'.repeat(32)}`)).rejects.toThrow(/ML-DSA-87/);
  });
});

describe('the signArbitrary data is only the digest', () => {
  it('is 0x plus 32 lowercase bytes and never includes a secret or JSON', () => {
    const digest = `0x${'AB'.repeat(32)}` as const;
    const data = qorexSignData(digest);
    expect(data).toBe(`0x${'ab'.repeat(32)}`);
    expect(data).toHaveLength(66);
    expect(data.startsWith('{') || data.includes('secret')).toBe(false);
    expect(() => qorexSignData('0x1234' as const)).toThrow(/32 bytes/);
  });
});
