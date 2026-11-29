// Shamir secret sharing over GF(P), P = 2^256 - 189 (Spec 3.4). Mirrors
// contracts/src/libs/Shamir.sol exactly:
//   f(x) = s + a_1 x + ... + a_{T-1} x^{T-1} mod P,
//   a_i = uint256(keccak256(abi.encode(DOM_COEF, seed, uint8(i)))) mod P.
// checkInterpolation implements the same integer relation as the Solidity
// lib (no modular inverse on chain); interpolateAtZero is the plain
// Lagrange recovery used by off-chain verifiers.
import { encodeHash, wordBytes32, wordUint } from './abi.mjs';
import { DOM_COEF } from './domains.mjs';

export const P = (1n << 256n) - 189n;

export function mod(a) {
  const r = a % P;
  return r >= 0n ? r : r + P;
}

export function modInv(a) {
  let [oldR, r] = [mod(a), P];
  let [oldS, s] = [1n, 0n];
  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
  }
  if (oldR !== 1n) throw new Error('not invertible');
  return mod(oldS);
}

function coefficient(seed, i) {
  const h = encodeHash([wordBytes32(DOM_COEF), wordBytes32(seed), wordUint(i)]);
  return BigInt(h) % P;
}

/// @notice Evaluate the dealing polynomial at x (1..255).
export function evalAt(secret, seed, t, x) {
  const s = BigInt(secret);
  if (s < 0n || s >= P) throw new Error('secret out of field');
  if (t < 1) throw new Error('t < 1');
  if (x < 1 || x > 255) throw new Error('x out of range');
  let y = 0n;
  for (let i = t - 1; i >= 1; i--) {
    y = mod(y * BigInt(x) + coefficient(seed, i));
  }
  return mod(y * BigInt(x) + s);
}

/// @notice Lagrange interpolation at 0 (plain recovery, off chain only).
export function interpolateAtZero(xs, ys) {
  if (xs.length === 0 || xs.length !== ys.length) throw new Error('bad shares');
  let acc = 0n;
  for (let i = 0; i < xs.length; i++) {
    let num = 1n;
    let den = 1n;
    for (let j = 0; j < xs.length; j++) {
      if (j === i) continue;
      num = mod(num * BigInt(xs[j]));
      den = mod(den * (BigInt(xs[j]) - BigInt(xs[i])));
    }
    acc = mod(acc + mod(BigInt(ys[i]) * num * modInv(den)));
  }
  return acc;
}

/// @notice The Solidity integer relation: sClaim * D == sum_i ys[i] * coef_i.
///      Mirrors Shamir.checkInterpolation line for line (signed small ints).
export function checkInterpolation(xs, ys, sClaim) {
  const n = xs.length;
  if (n === 0 || n !== ys.length) return false;
  const s = BigInt(sClaim);
  if (s >= P) return false;
  for (let i = 0; i < n; i++) {
    if (xs[i] < 1) return false;
    if (BigInt(ys[i]) >= P) return false;
    if (i > 0 && xs[i] <= xs[i - 1]) return false;
  }
  const absDens = [];
  const signs = [];
  let d = 1n;
  for (let i = 0; i < n; i++) {
    let den = 1n;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      den *= BigInt(xs[j]) - BigInt(xs[i]);
    }
    absDens[i] = den >= 0n ? den : -den;
    signs[i] = den >= 0n ? 1n : -1n;
    d *= absDens[i];
  }
  const dMod = d % P;
  let lhs = (s * dMod) % P;
  let rhs = 0n;
  for (let i = 0; i < n; i++) {
    let num = 1n;
    let q = 1n;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      num *= BigInt(xs[j]);
      q *= absDens[j];
    }
    const coef = num * signs[i] * q;
    const coefMod = coef >= 0n ? coef % P : (P - (-coef % P)) % P;
    rhs = (rhs + (BigInt(ys[i]) * coefMod) % P) % P;
  }
  return lhs === rhs;
}
