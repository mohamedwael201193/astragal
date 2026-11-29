// Verify every committed ML-DSA-87 fixture with TWO independent
// implementations: @noble/post-quantum and @qorechain/pqc. A signature only
// counts as real if both agree. Also checks sizes and the message layout
// (99 bytes: prefix + 0x + 64 lowercase hex of the digest).
// Run with: node script/verify-fixtures.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ml_dsa87 as noble } from '@noble/post-quantum/ml-dsa.js';
import { mldsa87 as pqc } from '@qorechain/pqc';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures');
const PREFIX = 'qorechain-msg-v1|qorechain-diana|';

const hexToBytes = (h) => new Uint8Array(Buffer.from(h.replace(/^0x/, ''), 'hex'));
const fixture = JSON.parse(readFileSync(join(DIR, 'mldsa.json'), 'utf8'));

let failures = 0;
const fail = (msg) => {
  failures++;
  console.error(`FAIL: ${msg}`);
};

const pks = new Map(fixture.identities.map((i) => [i.name, i.pk]));
for (const id of fixture.identities) {
  if (hexToBytes(id.pk).length !== 2592) fail(`identity ${id.name}: pk is not 2592 bytes`);
}
for (const s of fixture.signatures) {
  const pk = pks.get(s.identity);
  if (!pk) {
    fail(`signature ${s.kind}: unknown identity ${s.identity}`);
    continue;
  }
  if (s.msg.length !== 99) fail(`${s.identity}/${s.kind}: msg is not 99 bytes`);
  if (s.msg !== PREFIX + s.digest) fail(`${s.identity}/${s.kind}: msg != prefix + digest`);
  const msgBytes = new TextEncoder().encode(s.msg);
  const pkBytes = hexToBytes(pk);
  const sigBytes = hexToBytes(s.sig);
  if (sigBytes.length !== 4627) fail(`${s.identity}/${s.kind}: sig is not 4627 bytes`);
  if (!noble.verify(sigBytes, msgBytes, pkBytes)) fail(`${s.identity}/${s.kind}: noble verify false`);
  if (!pqc.verify(pkBytes, msgBytes, sigBytes)) fail(`${s.identity}/${s.kind}: pqc verify false`);
}

if (failures > 0) {
  console.error(`${failures} fixture check(s) failed`);
  process.exit(1);
}
console.log(`fixtures OK: ${fixture.identities.length} identities, ${fixture.signatures.length} signatures, both implementations agree`);
