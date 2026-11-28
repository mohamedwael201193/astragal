// Seal wrapper — the ONLY module that imports @qorechain/qoreseal (P4).
// P4 OUTCOME (verified live in Node, 2026-11-29, qoreseal 0.1.0):
// - There is NO `sealToAddress` export. The real calls are:
//     seal({chainId, purpose, recipients: [{mlkemPublicKey}], plaintext,
//           mode}) -> Uint8Array
//     open({chainId, purpose, envelope, keys}) -> Uint8Array
//     sealKeysFromSeed(seed32) -> {mlkemPublicKey, mlkemSecretKey,
//           x25519PublicKey, x25519SecretKey}
// - `sealToAddresses` / `fetchKemKey` / `resolveRecipient` are NOT exported
//   from the package index (network subpath only), so the anchor fetches the
//   keeper's ML-KEM key via REST itself (keeper/lib/chain.mjs kemKeyOf) and
//   seals with `seal`.
// - HYBRID mode needs the recipient's card (x25519 key); the on-chain KEM
//   registry publishes only the ML-KEM key, and resolveRecipient throws
//   RECIPIENT_NEEDS_X25519 without a card. Astragal therefore seals in
//   mode 'mlkem' (KEM-only): 160-byte plaintext -> 1,848-byte envelope
//   (56 + 1,632 + 160), verified by a live seal/open roundtrip.
//   If a keeper later publishes a recipient card, switch mode to 'hybrid'.
// - Purpose is fixed: "astragal-share-v1". Chain id "qorechain-diana".
import { keccak256 } from 'viem';

export const SEAL_CHAIN_ID = 'qorechain-diana';
export const SEAL_PURPOSE = 'astragal-share-v1';
export const SEAL_MODE = 'mlkem'; // KEM-only (see above)

const toBytes = (v) => (typeof v === 'string' ? Buffer.from(v.replace(/^0x/, ''), 'hex') : Buffer.from(v));
const toHex = (b) => `0x${Buffer.from(b).toString('hex')}`;

export async function sealShare({ plaintext, mlkemPublicKey, purpose = SEAL_PURPOSE }) {
  const seal = await import('@qorechain/qoreseal');
  const env = seal.seal({
    chainId: SEAL_CHAIN_ID, purpose, mode: SEAL_MODE,
    recipients: [{ mlkemPublicKey: toBytes(mlkemPublicKey) }],
    plaintext: toBytes(plaintext),
  });
  return toHex(env);
}

export async function openShare({ envelope, kemSeed, purpose = SEAL_PURPOSE }) {
  const seal = await import('@qorechain/qoreseal');
  const keys = seal.sealKeysFromSeed(toBytes(kemSeed));
  const pt = seal.open({ chainId: SEAL_CHAIN_ID, purpose, envelope: toBytes(envelope), keys });
  return toHex(pt);
}

export const kemKeyHash = (kemKeyBytes) => keccak256(toHex(kemKeyBytes));
