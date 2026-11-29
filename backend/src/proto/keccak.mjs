// keccak256 (original Keccak padding, NOT SHA3) in pure JS, no dependencies.
// Mirrors the EVM KECCAK256 opcode byte for byte. Verified against the
// well-known vectors in keccak.selfTest().
const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n, 0x000000000000808bn,
  0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an, 0x0000000000000088n,
  0x0000000080008009n, 0x000000008000000an, 0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n,
  0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const RHO = [
  0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8,
  18, 2, 61, 56, 14,
];
const MASK64 = (1n << 64n) - 1n;

function rotl(x, n) {
  return ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK64;
}

function keccakF(state) {
  for (let round = 0; round < 24; round++) {
    // Theta
    const c = new Array(5);
    for (let x = 0; x < 5; x++) {
      c[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
    }
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1);
      for (let y = 0; y < 5; y++) state[x + 5 * y] ^= d;
    }
    // Rho + Pi
    const b = new Array(25);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(state[x + 5 * y], RHO[x + 5 * y]);
      }
    }
    // Chi
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        state[x + 5 * y] = b[x + 5 * y] ^ (~b[(x + 1) % 5 + 5 * y] & b[(x + 2) % 5 + 5 * y]);
      }
    }
    // Iota
    state[0] ^= RC[round];
  }
}

/// @notice keccak256 of `data` (Uint8Array or hex string "0x...").
export function keccak256(data) {
  let bytes;
  if (typeof data === 'string') {
    const hex = data.startsWith('0x') ? data.slice(2) : data;
    bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  } else {
    bytes = data;
  }
  const state = new Array(25).fill(0n);
  const rate = 136; // 1088 bits
  // Absorb full blocks.
  let offset = 0;
  while (offset + rate <= bytes.length) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let j = 0; j < 8; j++) lane |= BigInt(bytes[offset + 8 * i + j]) << BigInt(8 * j);
      state[i] ^= lane;
    }
    keccakF(state);
    offset += rate;
  }
  // Final block: Keccak pad10*1 with suffix 0x01.
  const block = new Uint8Array(rate);
  block.set(bytes.subarray(offset));
  block[bytes.length - offset] |= 0x01;
  block[rate - 1] |= 0x80;
  for (let i = 0; i < rate / 8; i++) {
    let lane = 0n;
    for (let j = 0; j < 8; j++) lane |= BigInt(block[8 * i + j]) << BigInt(8 * j);
    state[i] ^= lane;
  }
  keccakF(state);
  // Squeeze 32 bytes (first 4 lanes, little-endian).
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    const lane = state[i];
    for (let j = 0; j < 8; j++) out[8 * i + j] = Number((lane >> BigInt(8 * j)) & 0xffn);
  }
  return '0x' + [...out].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/// @notice keccak256 of a UTF-8 string.
export function keccak256String(s) {
  return keccak256(new TextEncoder().encode(s));
}

/// @notice Assert the implementation matches the canonical vectors.
export function selfTest() {
  const empty = keccak256(new Uint8Array(0));
  if (empty !== '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470') {
    throw new Error(`keccak self-test failed (empty): ${empty}`);
  }
  const abc = keccak256String('abc');
  if (abc !== '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45') {
    throw new Error(`keccak self-test failed (abc): ${abc}`);
  }
  return true;
}
