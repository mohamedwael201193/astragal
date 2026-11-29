// TS-side checks: keccak vectors, Shamir roundtrip + integer relation,
// digest determinism. The cross-language proof itself is
// contracts/test/Vectors.t.sol (TS vectors vs on-chain libs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { keccak256String, selfTest } from '../src/keccak.mjs';
import { checkInterpolation, evalAt, interpolateAtZero } from '../src/shamir.mjs';
import { secretCommit } from '../src/digests.mjs';
import { DOM_SECRET } from '../src/domains.mjs';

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
