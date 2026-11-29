// Minimal abi.encode / abi.encodePacked helpers (Solidity encoding rules).
// Every value encodes as one 32-byte big-endian word, except encodePacked,
// which concatenates the raw bytes.
import { keccak256 } from './keccak.mjs';

export function hexToBytes(hex) {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (h.length % 2 !== 0) throw new Error(`odd hex length: ${hex}`);
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function bytesToHex(bytes) {
  return '0x' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/// @notice One 32-byte word holding a uint (BigInt or number).
export function wordUint(n) {
  const v = BigInt(n);
  if (v < 0n || v >= 1n << 256n) throw new Error(`uint out of range: ${n}`);
  const out = new Uint8Array(32);
  let x = v;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
}

/// @notice One 32-byte word holding an address (12 zero bytes + 20 bytes).
export function wordAddr(addr) {
  const b = hexToBytes(addr);
  if (b.length !== 20) throw new Error(`bad address: ${addr}`);
  const out = new Uint8Array(32);
  out.set(b, 12);
  return out;
}

/// @notice One 32-byte word holding a bytes32 value.
export function wordBytes32(hex) {
  const b = hexToBytes(hex);
  if (b.length !== 32) throw new Error(`bad bytes32: ${hex}`);
  return b;
}

/// @notice abi.encode(words...) — concatenation of 32-byte words.
export function encode(words) {
  const out = new Uint8Array(32 * words.length);
  words.forEach((w, i) => out.set(w, 32 * i));
  return out;
}

/// @notice keccak256(abi.encode(words...)).
export function encodeHash(words) {
  return keccak256(encode(words));
}

/// @notice abi.encodePacked(bytes32[]...) — raw concatenation (no padding).
export function encodePackedHex(hexValues) {
  const parts = hexValues.map((h) => hexToBytes(h));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/// @notice keccak256(abi.encodePacked(bytes32[]...)).
export function encodePackedHash(hexValues) {
  return keccak256(encodePackedHex(hexValues));
}
