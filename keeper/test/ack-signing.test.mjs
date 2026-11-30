// The key a keeper signs an ack digest with must be the key the chain has
// REGISTERED for that account, or _requireSig reverts BadSignature and only the
// direct send (where ack skips the check) ever lands. Measured 2026-11-30: the
// house keepers registered mldsa87.keygen(pqcSecret), not the shake256 key in
// unifiedAccountFromSeed, and every relayed ack reverted.
import { describe, expect, it } from 'vitest';
import { pickSigningKeyName } from '../keeper.mjs';

const bytes = (n) => Uint8Array.from({ length: 8 }, (_, i) => n + i);

describe('pickSigningKeyName', () => {
  it('picks the keygen key when that is what the chain registered', () => {
    expect(pickSigningKeyName(bytes(1), bytes(1), bytes(2))).toBe('keygen');
  });

  it('picks the unified key when that is what the chain registered', () => {
    expect(pickSigningKeyName(bytes(2), bytes(1), bytes(2))).toBe('unified');
  });

  it('refuses when neither candidate reproduces the registered key', () => {
    expect(pickSigningKeyName(bytes(3), bytes(1), bytes(2))).toBe(null);
    expect(pickSigningKeyName(null, bytes(1), bytes(2))).toBe(null);
    expect(pickSigningKeyName(bytes(1), null, null)).toBe(null);
  });
});
