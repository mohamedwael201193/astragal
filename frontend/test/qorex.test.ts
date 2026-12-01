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
