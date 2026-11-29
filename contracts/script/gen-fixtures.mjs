// Deterministic ML-DSA-87 fixtures for the real-crypto tests.
// Same input, same output, every run: fixed xorshift PRNG -> 32-byte seeds
// -> noble keygen -> deterministic signing ({ extraEntropy: false }).
// The committed fixture contains PUBLIC keys + signatures ONLY — no secret
// keys, no seeds. Anyone can regenerate the full set (including secrets,
// locally) by running this script again.
// Run with: node script/gen-fixtures.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { keccak256String } from '../../packages/proto/src/keccak.mjs';
import { bytesToHex, hexToBytes } from '../../packages/proto/src/abi.mjs';
import { evalAt } from '../../packages/proto/src/shamir.mjs';
import {
  ackDigest,
  anchorDigest,
  envelopesRoot,
  guestDigest,
  pqMessage,
  seatClaimDigest,
  secretCommit,
  shareCommit,
  sharesRoot,
} from '../../packages/proto/src/digests.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures');

// ---- deterministic PRNG (xorshift64*, fixed seed) ----
let st = 0x6669787475726573n; // "fixtures"
function rnd() {
  st ^= st >> 12n;
  st ^= st << 25n;
  st ^= st >> 27n;
  return (st * 0x2545f4914f6cdd1dn) & ((1n << 64n) - 1n);
}
function rndBytes32() {
  const b = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    const v = rnd();
    for (let j = 0; j < 8; j++) b[8 * i + j] = Number((v >> BigInt(8 * j)) & 0xffn);
  }
  return b;
}

const bx = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const hexAddr = (digit) => `0x${digit.repeat(40)}`;

// Fixed protocol inputs (same placeholders as packages/proto/gen-vectors.mjs).
const CHAINID = 9800n;
const CORE = hexAddr('1');
const REGISTRY = hexAddr('2');
const R = 7n;
const DEALER = hexAddr('a');
const GUEST = hexAddr('b');
const KEEPER = hexAddr('c');
const REFUND_TO = hexAddr('d');
const ANCHOR_BOND = 200000000000000000n;
const DEADLINE = 1100n;
const SECRET = 2222n;
const SEED = keccak256String('seed-1');

// Realistic roots from a t=3 dealing over seats 1..5 (as in gen-vectors.mjs).
const shareCommits = [];
const envelopes = [];
for (let seat = 1; seat <= 5; seat++) {
  const y = evalAt(SECRET, SEED, 3, seat);
  shareCommits.push(shareCommit(CHAINID, CORE, R, DEALER, seat, y));
  envelopes.push(seat <= 4 ? bx(seat) : '0x');
}
const SHARES_ROOT = sharesRoot(shareCommits);
const ENVELOPES_ROOT = envelopesRoot(envelopes.map((e) => hexToBytes(e)));
const SECRET_COMMIT = secretCommit(CHAINID, CORE, R, DEALER, SECRET);
const GUEST_SECRET_COMMIT = secretCommit(CHAINID, CORE, R, GUEST, 1111n);

const NAMES = ['keeper1', 'keeper2', 'keeper3', 'keeper4', 'guest1', 'anchor1'];
const identities = [];
const keypairs = new Map();
for (const name of NAMES) {
  const seed = rndBytes32();
  const kp = ml_dsa87.keygen(seed);
  if (kp.publicKey.length !== 2592) throw new Error(`bad pk length for ${name}`);
  identities.push({ name, pk: bytesToHex(kp.publicKey) });
  keypairs.set(name, kp);
}

function sign(name, kind, digest) {
  const kp = keypairs.get(name);
  const msg = pqMessage(digest);
  const msgBytes = new TextEncoder().encode(msg);
  if (msgBytes.length !== 99) throw new Error('msg must be 99 bytes');
  const sig = ml_dsa87.sign(msgBytes, kp.secretKey, { extraEntropy: false });
  if (sig.length !== 4627) throw new Error(`bad sig length for ${name}/${kind}`);
  if (!ml_dsa87.verify(sig, msgBytes, kp.publicKey)) throw new Error(`self-verify failed for ${name}/${kind}`);
  return { identity: name, kind, digest, msg, sig: bytesToHex(sig) };
}

const signatures = [];
for (let i = 1; i <= 4; i++) {
  const name = `keeper${i}`;
  signatures.push(
    sign(name, 'ack', ackDigest(CHAINID, CORE, R, i, KEEPER, 1, DEADLINE)),
    sign(name, 'seatClaim', seatClaimDigest(CHAINID, REGISTRY, i, KEEPER, keccak256String(`kem${i}`), REFUND_TO, 0n, DEADLINE)),
  );
}
signatures.push(
  sign('guest1', 'guest', guestDigest(CHAINID, CORE, R, GUEST, GUEST_SECRET_COMMIT, DEADLINE)),
  sign(
    'anchor1',
    'anchor',
    anchorDigest(CHAINID, CORE, R, DEALER, SECRET_COMMIT, SHARES_ROOT, ENVELOPES_ROOT, REFUND_TO, ANCHOR_BOND, DEADLINE),
  ),
);
for (const name of NAMES) {
  signatures.push(sign(name, 'control', keccak256String('astragal-fixture')));
}

mkdirSync(DIR, { recursive: true });
const out = {
  meta: {
    algo: 'ML-DSA-87 (FIPS 204)',
    pkBytes: 2592,
    sigBytes: 4627,
    msgBytes: 99,
    note: 'Public keys + signatures only. No secret keys or seeds are committed; regenerate locally with script/gen-fixtures.mjs (deterministic).',
  },
  identitiesCount: identities.length,
  signaturesCount: signatures.length,
  identities,
  signatures,
};
writeFileSync(join(DIR, 'mldsa.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${identities.length} identities, ${signatures.length} signatures to ${join(DIR, 'mldsa.json')}`);
