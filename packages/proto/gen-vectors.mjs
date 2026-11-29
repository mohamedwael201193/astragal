// Deterministic cross-language vector generator. Same input, same output,
// every run (xorshift64 PRNG, fixed seed). Writes vectors/*.json.
// Self-checks before writing: keccak vectors, Lagrange recovery of every
// secret, and the integer-relation check (true/false) for every case.
// Run with: node gen-vectors.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selfTest as keccakSelfTest } from './src/keccak.mjs';
import { DOMAINS } from './src/domains.mjs';
import { P, checkInterpolation, evalAt, interpolateAtZero } from './src/shamir.mjs';
import {
  ackDigest,
  anchorDigest,
  derive,
  dicePlayDigest,
  envelopesRoot,
  guestDigest,
  pqMessage,
  raffleEntryDigest,
  roundValue,
  seatClaimDigest,
  seatLeaveDigest,
  secretCommit,
  shareCommit,
  sharesRoot,
  term,
} from './src/digests.mjs';
import { bytesToHex, hexToBytes } from './src/abi.mjs';
import { keccak256String } from './src/keccak.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'vectors');

// ---- deterministic PRNG (xorshift64*) ----
let st = 0x617374726167616cn; // "astragal" in hex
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
  return bytesToHex(b);
}
function rndSecret(max = 1_000_000_000n) {
  return (rnd() % max) + 1n;
}
const hexAddr = (digit) => `0x${digit.repeat(40)}`;
const bx = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');

// Fixed protocol inputs for the digest vectors.
const CHAINID = 9800n;
const CORE = hexAddr('1');
const REGISTRY = hexAddr('2');
const RAFFLE = hexAddr('3');
const DICE = hexAddr('4');

keccakSelfTest();

// ---- Shamir vectors ----
const shamirCases = [];
const shamirDefs = [
  { name: 't3-basic', t: 3, secret: 2222n, seed: keccak256String('seed-1') },
  { name: 't3-random', t: 3, secret: rndSecret(), seed: rndBytes32() },
  { name: 't5-random', t: 5, secret: rndSecret(), seed: rndBytes32() },
  { name: 't1-constant', t: 1, secret: 4242n, seed: rndBytes32() },
  { name: 't3-max', t: 3, secret: P - 1n, seed: rndBytes32() },
  { name: 't2-one', t: 2, secret: 1n, seed: rndBytes32() },
  { name: 't4-large', t: 4, secret: 1n << 200n, seed: rndBytes32() },
  { name: 't3-zero', t: 3, secret: 0n, seed: rndBytes32() },
];
for (const def of shamirDefs) {
  const shares = [];
  for (let x = 1; x <= 5; x++) {
    shares.push({ x, y: bx(evalAt(def.secret, def.seed, def.t, x)) });
  }
  // Recover from the first t shares (Lagrange at 0).
  const sub = shares.slice(0, def.t);
  const recovered = interpolateAtZero(sub.map((s) => s.x), sub.map((s) => BigInt(s.y)));
  if (recovered !== def.secret) throw new Error(`Lagrange failed for ${def.name}`);
  // Integer-relation check: true for the subset, false for wrong secret / tampered share.
  const ok = checkInterpolation(sub.map((s) => s.x), sub.map((s) => BigInt(s.y)), def.secret);
  if (!ok) throw new Error(`checkInterpolation false for ${def.name}`);
  const wrongSecret = checkInterpolation(sub.map((s) => s.x), sub.map((s) => BigInt(s.y)), (def.secret + 1n) % P);
  if (wrongSecret) throw new Error(`checkInterpolation true for wrong secret (${def.name})`);
  const tampered = sub.map((s) => BigInt(s.y));
  tampered[0] = (tampered[0] + 1n) % P;
  const tamperedOk = checkInterpolation(sub.map((s) => s.x), tampered, def.secret);
  if (tamperedOk) throw new Error(`checkInterpolation true for tampered share (${def.name})`);
  shamirCases.push({
    name: def.name,
    t: def.t,
    secret: bx(def.secret),
    seed: def.seed,
    sharesCount: shares.length,
    recoverCount: sub.length,
    shares,
    recoverFrom: sub.map((s) => s.x),
    recovered: bx(recovered),
    checkTrue: ok,
    checkWrongSecret: wrongSecret,
    checkTampered: tamperedOk,
  });
}

// ---- Digest vectors ----
const R = 7n;
const DEALER = hexAddr('a');
const GUEST = hexAddr('b');
const KEEPER = hexAddr('c');
const REFUND_TO = hexAddr('d');
const ANCHOR_BOND = 200000000000000000n; // 0.2 ether (LIVE param)
const DEADLINE = 1100n;
const SECRET = 2222n;
const SEED = keccak256String('seed-1');
// Realistic roots from a t=3 dealing over seats 1..5.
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

const digests = {
  meta: { chainid: bx(CHAINID), core: CORE, registry: REGISTRY, raffle: RAFFLE, dice: DICE },
  domains: DOMAINS,
  cases: [
    {
      name: 'secretCommit',
      inputs: { r: bx(7n), dealer: DEALER, secret: bx(2222n) },
      value: SECRET_COMMIT,
    },
    {
      name: 'shareCommit-seat1',
      inputs: { r: bx(7n), anchor: DEALER, seat: bx(1n), y: bx(evalAt(SECRET, SEED, 3, 1)) },
      value: shareCommits[0],
    },
    {
      name: 'guestDigest',
      inputs: { r: bx(7n), guest: GUEST, secretCommit: SECRET_COMMIT, deadline: bx(1100n) },
      value: guestDigest(CHAINID, CORE, R, GUEST, SECRET_COMMIT, DEADLINE),
    },
    {
      name: 'anchorDigest',
      inputs: {
        r: bx(7n),
        anchor: DEALER,
        secretCommit: SECRET_COMMIT,
        sharesRoot: SHARES_ROOT,
        envelopesRoot: ENVELOPES_ROOT,
        refundTo: REFUND_TO,
        anchorBond: bx(ANCHOR_BOND),
        deadline: bx(1100n),
      },
      value: anchorDigest(CHAINID, CORE, R, DEALER, SECRET_COMMIT, SHARES_ROOT, ENVELOPES_ROOT, REFUND_TO, ANCHOR_BOND, DEADLINE),
    },
    {
      name: 'ackDigest',
      inputs: { r: bx(7n), seat: bx(1n), keeper: KEEPER, mask: bx(1n), deadline: bx(1100n) },
      value: ackDigest(CHAINID, CORE, R, 1, KEEPER, 1, DEADLINE),
    },
    {
      name: 'seatClaimDigest-nonce0',
      inputs: { seat: bx(1n), keeper: KEEPER, kemKeyHash: keccak256String('kem1'), refundTo: REFUND_TO, nonce: bx(0n), deadline: bx(1100n) },
      value: seatClaimDigest(CHAINID, REGISTRY, 1, KEEPER, keccak256String('kem1'), REFUND_TO, 0n, DEADLINE),
    },
    {
      name: 'seatClaimDigest-nonce3',
      inputs: { seat: bx(2n), keeper: KEEPER, kemKeyHash: keccak256String('kem2'), refundTo: REFUND_TO, nonce: bx(3n), deadline: bx(1200n) },
      value: seatClaimDigest(CHAINID, REGISTRY, 2, KEEPER, keccak256String('kem2'), REFUND_TO, 3n, 1200n),
    },
    {
      name: 'seatLeaveDigest',
      inputs: { seat: bx(1n), keeper: KEEPER, nonce: bx(1n), deadline: bx(1100n) },
      value: seatLeaveDigest(CHAINID, REGISTRY, 1, KEEPER, 1n, DEADLINE),
    },
    {
      name: 'raffleEntryDigest',
      inputs: { raffleId: bx(1n), entrant: GUEST, deadline: bx(1100n) },
      value: raffleEntryDigest(CHAINID, RAFFLE, 1n, GUEST, DEADLINE),
    },
    {
      name: 'dicePlayDigest',
      inputs: { round: bx(7n), player: GUEST, deadline: bx(1100n) },
      value: dicePlayDigest(CHAINID, DICE, R, GUEST, DEADLINE),
    },
    {
      name: 'pqMessage-guestDigest',
      inputs: { digest: guestDigest(CHAINID, CORE, R, GUEST, SECRET_COMMIT, DEADLINE) },
      value: pqMessage(guestDigest(CHAINID, CORE, R, GUEST, SECRET_COMMIT, DEADLINE)),
    },
  ],
};

// ---- Recompute vectors ----
function recomputeCase(r, dealers) {
  // dealers: [{dealer, secret}]
  const terms = dealers.map((d) => ({ dealer: d.dealer, secret: bx(d.secret), kind: d.kind, term: term(BigInt(r), d.dealer, d.secret) }));
  let acc = 0n;
  for (const t of terms) acc ^= BigInt(t.term);
  const accHex = bx(acc);
  const value = roundValue(CHAINID, CORE, BigInt(r), accHex, dealers.filter((d) => d.kind === 'anchor').length, dealers.filter((d) => d.kind === 'guest').length);
  const derives = [
    { consumer: hexAddr('e'), salt: bx(7n), value: derive(value, hexAddr('e'), bx(7n)) },
    { consumer: hexAddr('f'), salt: bx(0n), value: derive(value, hexAddr('f'), bx(0n)) },
  ];
  return {
    r: bx(BigInt(r)),
    terms,
    acc: accHex,
    anchorsIncluded: dealers.filter((d) => d.kind === 'anchor').length,
    guestsIncluded: dealers.filter((d) => d.kind === 'guest').length,
    value,
    derives,
  };
}
const recompute = {
  meta: { chainid: bx(CHAINID), core: CORE },
  cases: [
    recomputeCase(7, [
      { dealer: DEALER, secret: 2222n, kind: 'anchor' },
      { dealer: GUEST, secret: 1111n, kind: 'guest' },
    ]),
    recomputeCase(8, [
      { dealer: DEALER, secret: 3333n, kind: 'anchor' },
      { dealer: hexAddr('9'), secret: 4444n, kind: 'anchor' },
    ]),
    recomputeCase(9, [
      { dealer: GUEST, secret: 5555n, kind: 'guest' },
      { dealer: hexAddr('8'), secret: 6666n, kind: 'guest' },
      { dealer: hexAddr('7'), secret: 7777n, kind: 'guest' },
    ]),
  ],
};

// ---- A/B vectors (Spec 2.17) ----
// Arms are computed here with roundValue directly; the node test calls
// abArms()/abPair() and must reproduce every value below.
function xorTerms(termHexes) {
  let acc = 0n;
  for (const t of termHexes) acc ^= BigInt(t);
  return bx(acc);
}
function armsFor(c) {
  const terms = c.terms.map((t) => t.term);
  const x = c.terms[0];
  const treatment = c.value;
  const recompute = roundValue(CHAINID, CORE, BigInt(c.r), xorTerms(terms), c.anchorsIncluded, c.guestsIncluded);
  const rest = terms.filter((t) => t !== x.term);
  const drop = roundValue(
    CHAINID,
    CORE,
    BigInt(c.r),
    xorTerms(rest),
    c.anchorsIncluded - (x.kind === 'anchor' ? 1 : 0),
    c.guestsIncluded - (x.kind === 'guest' ? 1 : 0),
  );
  return {
    chainid: bx(CHAINID),
    core: CORE,
    r: c.r,
    terms,
    xTerm: x.term,
    xKind: x.kind,
    value: treatment,
    anchorsIncluded: c.anchorsIncluded,
    guestsIncluded: c.guestsIncluded,
    expected: {
      treatment,
      recompute,
      drop,
      recomputeEqualsTreatment: recompute.toLowerCase() === treatment.toLowerCase(),
      dropDiffers: drop.toLowerCase() !== treatment.toLowerCase(),
    },
  };
}
function roundFor(r, dealers) {
  const c = recomputeCase(r, dealers);
  return { r: c.r, xSecret: bx(dealers[0].secret), arms: armsFor(c) };
}
function pairExpected(fault, control, labSecretReuse) {
  const armsOk = (a) => a.arms.expected.recomputeEqualsTreatment && a.arms.expected.dropDiffers;
  const xIncludedInBoth = armsOk(fault) && armsOk(control);
  const valuesDiffer = fault.arms.expected.treatment.toLowerCase() !== control.arms.expected.treatment.toLowerCase();
  const secretEqualLabOnly = labSecretReuse ? fault.xSecret === control.xSecret : null;
  return {
    xIncludedInBoth,
    valuesDiffer,
    secretEqualLabOnly,
    ok: xIncludedInBoth && valuesDiffer && (labSecretReuse ? secretEqualLabOnly === true : true),
  };
}
const ab = {
  meta: { chainid: bx(CHAINID), core: CORE },
  arms: recompute.cases.map((c) => armsFor(c)),
  pairs: [
    {
      name: 'live-pair',
      labSecretReuse: false,
      fault: roundFor(7, [
        { dealer: DEALER, secret: 2222n, kind: 'anchor' },
        { dealer: GUEST, secret: 1111n, kind: 'guest' },
      ]),
      control: roundFor(8, [
        { dealer: DEALER, secret: 3333n, kind: 'anchor' },
        { dealer: GUEST, secret: 1111n, kind: 'guest' },
      ]),
      expected: null, // filled below (derived, not hardcoded)
    },
    {
      name: 'lab-pair-secret-reuse',
      labSecretReuse: true,
      fault: roundFor(7, [
        { dealer: DEALER, secret: 2222n, kind: 'anchor' },
        { dealer: GUEST, secret: 1111n, kind: 'guest' },
      ]),
      control: roundFor(8, [
        { dealer: DEALER, secret: 2222n, kind: 'anchor' },
        { dealer: GUEST, secret: 1111n, kind: 'guest' },
      ]),
      expected: null, // filled below (derived, not hardcoded)
    },
  ],
};
for (const pair of ab.pairs) {
  pair.expected = pairExpected(pair.fault, pair.control, pair.labSecretReuse);
}

mkdirSync(DIR, { recursive: true });
writeFileSync(join(DIR, 'shamir.json'), JSON.stringify({ count: shamirCases.length, cases: shamirCases }, null, 2) + '\n');
digests.count = digests.cases.length;
writeFileSync(join(DIR, 'digests.json'), JSON.stringify(digests, null, 2) + '\n');
recompute.count = recompute.cases.length;
for (const c of recompute.cases) {
  c.termsCount = c.terms.length;
  c.derivesCount = c.derives.length;
}
writeFileSync(join(DIR, 'recompute.json'), JSON.stringify(recompute, null, 2) + '\n');
writeFileSync(join(DIR, 'ab.json'), JSON.stringify(ab, null, 2) + '\n');
console.log(`wrote ${shamirCases.length} shamir, ${digests.cases.length} digest, ${recompute.cases.length} recompute, ${ab.arms.length} arms, ${ab.pairs.length} pair vectors to ${DIR}`);
