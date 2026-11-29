// Key-status returndata vectors for the PqLib.keyStatus decoder.
// Each case is the RAW bytes a pqcKeyStatus(address) call would return, plus
// the exact decode PqLib must produce. Valid cases use a REAL ML-DSA-87
// public key (noble keygen, fixed seed); malformed cases are built by
// hand-mangling a valid tuple, one rule broken at a time.
// Run with: node script/gen-keystatus-vectors.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { encodeAbiParameters } from 'viem';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures');

// ---- deterministic PRNG (xorshift64*, fixed seed) ----
let st = 0x6b65797374617475n; // "keystatu"
function rnd() {
  st ^= st >> 12n;
  st ^= st << 25n;
  st ^= st >> 27n;
  return (st * 0x2545f4914f6cdd1dn) & ((1n << 64n) - 1n);
}
function rndBytes(n) {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = Number(rnd() & 0xffn);
  return b;
}
const hex = (b) => '0x' + Buffer.from(b).toString('hex');
const unhex = (h) => Buffer.from(h.replace(/^0x/, ''), 'hex');

const ABI = [
  { type: 'bool' },
  { type: 'uint8' },
  { type: 'bytes' },
  { type: 'bool' },
];
function tuple(registered, algoId, pk, proven) {
  return encodeAbiParameters(ABI, [registered, algoId, pk, proven]);
}
/// @notice Replace word `idx` (0-based, 32 bytes each) of a hex string.
function setWord(returndata, idx, value) {
  const bytes = unhex(returndata);
  const word = Buffer.alloc(32);
  word.writeBigUInt64BE(BigInt(value), 24);
  bytes.set(word, idx * 32);
  return hex(bytes);
}

const realPk = hex(ml_dsa87.keygen(new Uint8Array(32).fill(11)).publicKey);
const shortPk = hex(rndBytes(100));
const hugePk = hex(rndBytes(9000));

const cases = [];
function add(name, returndata, expected) {
  cases.push({ name, returndata, expected });
}

add('valid-registered-mldsa87', tuple(true, 1, realPk, true), {
  ok: true,
  registered: true,
  algoId: 1,
  possessionProven: true,
  pubkey: realPk,
});
add('valid-unregistered', tuple(false, 0, '0x', false), {
  ok: true,
  registered: false,
  algoId: 0,
  possessionProven: false,
  pubkey: '0x',
});
add('valid-other-algo', tuple(true, 2, realPk, true), {
  ok: true,
  registered: true,
  algoId: 2,
  possessionProven: true,
  pubkey: realPk,
});
add('valid-unproven', tuple(true, 1, realPk, false), {
  ok: true,
  registered: true,
  algoId: 1,
  possessionProven: false,
  pubkey: realPk,
});
add('valid-short-pk', tuple(true, 1, shortPk, true), {
  ok: true,
  registered: true,
  algoId: 1,
  possessionProven: true,
  pubkey: shortPk,
});
const valid = tuple(true, 1, realPk, true);
add('short-returndata', hex(unhex(valid).subarray(0, 100)), {
  ok: false,
  registered: false,
  algoId: 0,
  possessionProven: false,
  pubkey: null,
});
add('bad-offset', setWord(valid, 2, 0xa0), {
  ok: false,
  registered: false,
  algoId: 0,
  possessionProven: false,
  pubkey: null,
});
add('trailing-garbage', hex(Buffer.concat([unhex(valid), Buffer.alloc(32)])), {
  ok: false,
  registered: false,
  algoId: 0,
  possessionProven: false,
  pubkey: null,
});
add('huge-pk', tuple(true, 1, hugePk, true), {
  ok: false,
  registered: false,
  algoId: 0,
  possessionProven: false,
  pubkey: null,
});
add('truncated-total', hex(unhex(valid).subarray(0, unhex(valid).length - 1)), {
  ok: false,
  registered: false,
  algoId: 0,
  possessionProven: false,
  pubkey: null,
});
add('registered-two', setWord(valid, 0, 2), {
  ok: false,
  registered: false,
  algoId: 0,
  possessionProven: false,
  pubkey: null,
});
add('possession-two', setWord(valid, 3, 2), {
  ok: false,
  registered: false,
  algoId: 0,
  possessionProven: false,
  pubkey: null,
});
add('algo-256', setWord(valid, 1, 256), {
  ok: false,
  registered: false,
  algoId: 0,
  possessionProven: false,
  pubkey: null,
});

mkdirSync(DIR, { recursive: true });
writeFileSync(join(DIR, 'keystatus.json'), JSON.stringify({ count: cases.length, cases }, null, 2) + '\n');
console.log(`wrote ${cases.length} key-status vectors to ${join(DIR, 'keystatus.json')}`);
