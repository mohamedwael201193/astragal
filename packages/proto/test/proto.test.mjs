// TS-side checks: keccak vectors, Shamir roundtrip + integer relation,
// digest determinism. The cross-language proof itself is
// contracts/test/Vectors.t.sol (TS vectors vs on-chain libs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { keccak256String, selfTest } from '../src/keccak.mjs';
import { checkInterpolation, evalAt, interpolateAtZero } from '../src/shamir.mjs';
import { secretCommit } from '../src/digests.mjs';
import { DOM_SECRET } from '../src/domains.mjs';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifyAddress,
  countOutsideAnchors,
  countOutsideGuests,
  countSeats,
  independenceStatus,
} from '../src/independence.mjs';
import { abArms, abPair } from '../src/recompute.mjs';

const vectorsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'vectors');
const load = (name) => JSON.parse(readFileSync(join(vectorsDir, name), 'utf8'));

test('keccak canonical vectors', () => {
  selfTest();
});

test('shamir roundtrip + integer relation', () => {
  const seed = keccak256String('seed-1');
  const secret = 2222n;
  const shares = [1, 2, 3].map((x) => ({ x, y: evalAt(secret, seed, 3, x) }));
  assert.equal(interpolateAtZero(shares.map((s) => s.x), shares.map((s) => s.y)), secret);
  assert.equal(checkInterpolation(shares.map((s) => s.x), shares.map((s) => s.y), secret), true);
  assert.equal(checkInterpolation(shares.map((s) => s.x), shares.map((s) => s.y), secret + 1n), false);
});

test('digests deterministic + tags', () => {
  const core = '0x' + '1'.repeat(40);
  const dealer = '0x' + 'a'.repeat(40);
  const a = secretCommit(9800n, core, 7n, dealer, 2222n);
  const b = secretCommit(9800n, core, 7n, dealer, 2222n);
  assert.equal(a, b);
  assert.equal(DOM_SECRET, keccak256String('ASTRAGAL_SECRET_V1'));
});

test('independence vectors (Spec 2.16)', () => {
  const v = load('independence.json');
  for (const c of v.classify) {
    assert.equal(
      classifyAddress({
        address: c.address,
        team: v.team,
        sponsor: v.sponsor,
        firstFunder: c.firstFunder,
        firstFunderOfFunder: c.firstFunderOfFunder,
        traceOk: c.traceOk,
      }),
      c.expected,
      c.name,
    );
  }
  for (const c of v.status) assert.equal(independenceStatus(c.classes), c.expected, c.name);
  for (const c of v.counts) assert.deepEqual(countSeats(c.seats, { faucets: v.faucets }), c.expected, c.name);
  for (const c of v.outsideAnchors) assert.equal(countOutsideAnchors(c.anchors), c.expected, c.name);
  for (const c of v.outsideGuests) assert.equal(countOutsideGuests(c.guests), c.expected, c.name);
});

test('ab vectors (Spec 2.17)', () => {
  const v = load('ab.json');
  const armsOf = (side) =>
    abArms({
      chainid: BigInt(side.arms.chainid),
      core: side.arms.core,
      r: BigInt(side.arms.r),
      terms: side.arms.terms,
      xTerm: side.arms.xTerm,
      xKind: side.arms.xKind,
      value: side.arms.value,
      anchorsIncluded: side.arms.anchorsIncluded,
      guestsIncluded: side.arms.guestsIncluded,
    });
  for (const a of v.arms) {
    assert.deepEqual(armsOf({ arms: a }), a.expected);
  }
  for (const p of v.pairs) {
    const got = abPair({
      fault: { arms: armsOf(p.fault), xSecret: p.fault.xSecret },
      control: { arms: armsOf(p.control), xSecret: p.control.xSecret },
      labSecretReuse: p.labSecretReuse,
    });
    assert.deepEqual(got, { ...p.expected, faultVia: 'reconstructed', controlVia: 'revealed' });
  }
});
