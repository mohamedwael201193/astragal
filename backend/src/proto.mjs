// Protocol byte formats — Spec 2.4. Scaffold copy; the canonical source is
// packages/proto (Phase 1). scripts/sync-proto.mjs overwrites this directory
// from packages/proto/src once the ABI/spec freeze (gate 1.G) lands.
// All hashes are keccak256 over Solidity abi.encode of the listed fields.
// chainId 9800, P = 2^256 - 189.
import { encodeAbiParameters, keccak256, toBytes } from 'viem';

export const CHAIN_ID = 9800;
export const P = 2n ** 256n - 189n;
export const N = 5;
export const T = 3;
export const A = 4;

const tag = (name) => keccak256(toBytes(name));
export const DOM = {
  SECRET: tag('ASTRAGAL_SECRET_V1'),
  SHARE: tag('ASTRAGAL_SHARE_V1'),
  COEF: tag('ASTRAGAL_COEF_V1'),
  TERM: tag('ASTRAGAL_TERM_V1'),
  OUT: tag('ASTRAGAL_OUT_V1'),
  DERIVE: tag('ASTRAGAL_DERIVE_V1'),
  GUEST_COMMIT: tag('ASTRAGAL_GUEST_COMMIT_V1'),
  ANCHOR_COMMIT: tag('ASTRAGAL_ANCHOR_COMMIT_V1'),
  ACK: tag('ASTRAGAL_ACK_V1'),
  SEAT_CLAIM: tag('ASTRAGAL_SEAT_CLAIM_V1'),
  SEAT_LEAVE: tag('ASTRAGAL_SEAT_LEAVE_V1'),
  RAFFLE_ENTRY: tag('ASTRAGAL_RAFFLE_ENTRY_V1'),
  DICE_PLAY: tag('ASTRAGAL_DICE_PLAY_V1'),
};

const enc = (types, values) =>
  keccak256(encodeAbiParameters(types.map((t) => (typeof t === 'string' ? { type: t } : t)), values));
const B32 = 'bytes32';
const ADDR = 'address';
const U64 = 'uint64';
const U8 = 'uint8';
const U16 = 'uint16';

export const secretCommit = (contract, round, dealer, s) =>
  enc([B32, 'uint256', ADDR, U64, ADDR, 'uint256'], [DOM.SECRET, BigInt(CHAIN_ID), contract, BigInt(round), dealer, BigInt(s)]);
export const shareCommit = (contract, round, dealer, seat, y) =>
  enc([B32, 'uint256', ADDR, U64, ADDR, U8, 'uint256'], [DOM.SHARE, BigInt(CHAIN_ID), contract, BigInt(round), dealer, seat, BigInt(y)]);
export function concatBytes(hexes) {
  const bufs = hexes.map((h) => Buffer.from(h.slice(2), 'hex'));
  return `0x${Buffer.concat(bufs).toString('hex')}`;
}
// keccak256(abi.encodePacked(c1..cN)) — encodePacked of 32-byte hashes only.
export function packedKeccak(hexes) {
  return keccak256(concatBytes(hexes));
}
export const sharesRootOf = (commits) => packedKeccak(commits);
export const envelopesRootOf = (envelopes) =>
  packedKeccak(envelopes.map((e) => (e === '0x' || e === '' ? keccak256('0x') : keccak256(e))));
export const termOf = (round, dealer, s) =>
  enc([B32, U64, ADDR, 'uint256'], [DOM.TERM, BigInt(round), dealer, BigInt(s)]);
export const valueOf = (contract, round, acc, anchorsIncluded, guestsIncluded) =>
  enc([B32, 'uint256', ADDR, U64, B32, U8, U16],
    [DOM.OUT, BigInt(CHAIN_ID), contract, BigInt(round), acc, anchorsIncluded, guestsIncluded]);
export const deriveValue = (contract, round, acc, anchors, guests, consumer, salt) =>
  enc([B32, B32, ADDR, B32], [DOM.DERIVE, valueOf(contract, round, acc, anchors, guests), consumer, salt]);

export const guestDigest = (contract, round, guest, secretCommitHash, deadline) =>
  enc([B32, 'uint256', ADDR, U64, ADDR, B32, U64],
    [DOM.GUEST_COMMIT, BigInt(CHAIN_ID), contract, BigInt(round), guest, secretCommitHash, BigInt(deadline)]);
export const anchorDigest = (contract, round, anchor, secretCommitHash, sharesRootHash, envelopesRootHash, refundTo, bondWei, deadline) =>
  enc([B32, 'uint256', ADDR, U64, ADDR, B32, B32, B32, ADDR, 'uint256', U64],
    [DOM.ANCHOR_COMMIT, BigInt(CHAIN_ID), contract, BigInt(round), anchor, secretCommitHash, sharesRootHash, envelopesRootHash, refundTo, BigInt(bondWei), BigInt(deadline)]);
export const ackDigest = (contract, round, seat, keeper, mask, deadline) =>
  enc([B32, 'uint256', ADDR, U64, U8, ADDR, U8, U64],
    [DOM.ACK, BigInt(CHAIN_ID), contract, BigInt(round), seat, keeper, mask, BigInt(deadline)]);
export const seatClaimDigest = (registry, seat, keeper, kemKeyHash, refundTo, nonce, deadline) =>
  enc([B32, ADDR, U8, ADDR, B32, ADDR, 'uint256', U64],
    [DOM.SEAT_CLAIM, registry, seat, keeper, kemKeyHash, refundTo, BigInt(nonce), BigInt(deadline)]);
export const seatLeaveDigest = (registry, seat, keeper, nonce, deadline) =>
  enc([B32, ADDR, U8, ADDR, 'uint256', U64],
    [DOM.SEAT_LEAVE, registry, seat, keeper, BigInt(nonce), BigInt(deadline)]);

// QoreSign byte string: "qorechain-msg-v1|qorechain-diana|0x" + 64 lowercase hex (99 bytes).
export const pqMessage = (digest) => `qorechain-msg-v1|qorechain-diana|0x${digest.slice(2).toLowerCase()}`;

// --- Shamir over GF(P) ------------------------------------------------------
const mod = (x) => ((x % P) + P) % P;
export function shamirCoeffs(seed, t) {
  const coeffs = [];
  for (let i = 1; i < t; i++) {
    coeffs.push(BigInt(enc([B32, B32, U8], [DOM.COEF, seed, i])) % P);
  }
  return coeffs;
}
export function evalAt(s, seed, t, x) {
  const a = shamirCoeffs(seed, t);
  let y = BigInt(s);
  let xp = 1n;
  const xb = BigInt(x);
  for (const c of a) {
    xp = mod(xp * xb);
    y = mod(y + c * xp);
  }
  return y;
}
export function dealShares(s, seed, t, n) {
  const shares = [];
  for (let j = 1; j <= n; j++) shares.push(evalAt(s, seed, t, j));
  return shares;
}
// Integer Lagrange relation without modular inverse (matches Shamir.sol checkInterpolation).
export function checkInterpolation(xs, ys, sClaim) {
  if (xs.length !== ys.length || xs.length === 0) return false;
  if (BigInt(sClaim) >= P) return false;
  const n = xs.length;
  let D = 1n;
  const dens = [];
  for (let i = 0; i < n; i++) {
    let den = 1n;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      den *= BigInt(xs[j]) - BigInt(xs[i]);
    }
    dens.push(den);
    D *= den < 0n ? -den : den;
  }
  let sum = 0n;
  for (let i = 0; i < n; i++) {
    let num = 1n;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      num *= BigInt(xs[j]);
    }
    const den = dens[i];
    const sign = den < 0n ? -1n : 1n;
    const coef = sign * num * (D / (den < 0n ? -den : den));
    sum += BigInt(ys[i]) * coef;
  }
  return mod(BigInt(sClaim) * D) === mod(sum);
}
export function xorTerms(terms) {
  let acc = 0n;
  for (const t of terms) acc ^= BigInt(t);
  return `0x${acc.toString(16).padStart(64, '0')}`;
}
