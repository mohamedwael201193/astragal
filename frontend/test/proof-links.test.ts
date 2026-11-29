// Proof-link builders (Builder 1 #1, 2026-11-29): every hash/address on the
// site links to the backend proof endpoint, because explore.qore.network
// /tx/ looks up Cosmos hashes only, defaults to Mainnet, and has no
// testnet URL form — an EVM hash can never resolve there.
import { describe, it, expect } from 'vitest';
import { PROOF_TX, PROOF_ADDR, EXPLORER_TX_COSMOS, EXPLORER_ADDR, API_URL } from '../src/lib/labels';

const SNAP1 = '0x22bceb210479fa6e615294917d119f2b58af839175d5862a9889b9f26ba57c33';
const SNAP1_COSMOS = '9EC09492FD73F399347E33D531D3481CC0F785EC9C921F40EF0D235AD84D1E32';
const RANDPROBE = '0xa00d598526cacf9029d0d5e6fdab2c66f6fa5ca0';

describe('proof links', () => {
  it('PROOF_TX points at the backend proof endpoint with the bare lowercase hash', () => {
    expect(PROOF_TX(SNAP1)).toBe(`${API_URL}/api/proof/tx/22bceb210479fa6e615294917d119f2b58af839175d5862a9889b9f26ba57c33`);
    expect(PROOF_TX(SNAP1.slice(2).toUpperCase())).toBe(PROOF_TX(SNAP1));
    expect(PROOF_TX(SNAP1)).not.toContain('explore.qore.network');
  });
  it('PROOF_ADDR points at the backend proof endpoint for the address', () => {
    expect(PROOF_ADDR(RANDPROBE)).toBe(`${API_URL}/api/proof/address/${RANDPROBE}`);
    expect(PROOF_ADDR(RANDPROBE)).not.toContain('explore.qore.network');
  });
  it('EXPLORER_TX_COSMOS uses the UPPERCASE Cosmos hash (the explorer search normalizes to upper)', () => {
    expect(EXPLORER_TX_COSMOS(SNAP1_COSMOS.toLowerCase())).toBe(`https://explore.qore.network/tx/${SNAP1_COSMOS}`);
    expect(EXPLORER_TX_COSMOS(SNAP1_COSMOS)).toBe(`https://explore.qore.network/tx/${SNAP1_COSMOS}`);
  });
  it('the explorer address form is unchanged (0x addresses are accepted there)', () => {
    expect(EXPLORER_ADDR(RANDPROBE)).toBe(`https://explore.qore.network/address/${RANDPROBE}`);
  });
});
