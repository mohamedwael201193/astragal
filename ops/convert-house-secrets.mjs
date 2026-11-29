// ops/convert-house-secrets.mjs — A/B pair prep (read-only on house files).
//
// The house keeper/guest secrets live in mnemonic format
// (~/workspace/user/files/astragal-house-<role>.json: {mnemonic, kemSeedHex}).
// The A19 runner (contracts/lab/attacks.mjs) and the keeper daemons need
// {secp, pqcSecret, kemSeed}, where pqcSecret is the 32-byte KEYGEN SEED
// of the REGISTERED ML-DSA-87 keypair — NOT the raw secret the SDK
// derives from. Two SDK derivations exist and they differ:
//
//   mnemonic accounts (deriveUnifiedAccount):
//     seed = shake256("qorechain:pqc:v1|<cosmos>|<mnemonic>")
//   secp accounts (unifiedAccountFromSeed {pqcSecret}):
//     seed = shake256("qorechain:pqc:recovery:v1|<cosmos>|" || pqcSecret)
//   (SDK pqcKeyFromRecoverySecret; the raw pqcSecret is the recovery
//   secret, the keypair is keygen(shake256(domain || secret)).)
//
// This converts WITHOUT changing any key, and VERIFIES the derivation:
// keygen(seed).publicKey must equal the registered unified.pqc.publicKey
// (for mnemonic files) or the unifiedAccountFromSeed pqc.publicKey
// (for secp files, whose registration used that exact call).
//
//   node ops/convert-house-secrets.mjs --roles guest,keeper-1,keeper-2,keeper-3,keeper-4 [--out-dir /tmp/a19-secrets]
//   node ops/convert-house-secrets.mjs --secp-file ~/workspace/user/files/astragal-house-anchor-1.json --out anchor.json
//
// Writes mode-600 files to --out-dir only (default /tmp/a19-secrets —
// ephemeral, never committed). Prints addresses + verification booleans
// only; never prints a secret, mnemonic or seed.
import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const { deriveUnifiedAccount, unifiedAccountFromSeed, hexToBech32 } = require('@qorechain/sdk');
const { mldsa87, shake256 } = require('@qorechain/pqc');

const args = process.argv.slice(2);
const flag = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : null;
};
const ROLES = (flag('--roles') ?? 'guest,keeper-1,keeper-2,keeper-3,keeper-4').split(',').map((s) => s.trim());
const OUT_DIR = flag('--out-dir') ?? '/tmp/a19-secrets';
const FILES = join(process.env.HOME ?? '', 'workspace', 'user', 'files');
const PQC_SEED_CONTEXT = 'qorechain:pqc:v1|';
const KEY_DOMAIN = 'qorechain:pqc:recovery:v1';

const outName = (role) => (role === 'guest' ? 'guest.json' : `${role}.json`);
const srcName = (role) => (role === 'guest' ? 'astragal-house-guest-1.json' : `astragal-house-${role}.json`);

async function writeA19(out, triple, meta) {
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(out, `${JSON.stringify(triple, null, 2)}\n`, { mode: 0o600 });
  await chmod(out, 0o600);
  console.log(JSON.stringify(meta));
}

// ---- secp-format file (house anchor): raw pqcSecret is the recovery
// secret; the A19 keygen seed is shake256(domain || secret). ----
if (flag('--secp-file')) {
  const src = flag('--secp-file');
  const outFile = flag('--out') ?? 'anchor.json';
  const saved = JSON.parse(await readFile(src, 'utf8'));
  if (!saved.secp || !saved.pqcSecret || !saved.kemSeed) throw new Error(`${src}: needs {secp, pqcSecret, kemSeed}`);
  const secpBytes = Buffer.from(String(saved.secp).replace(/^0x/, ''), 'hex');
  const rawSecret = Buffer.from(String(saved.pqcSecret).replace(/^0x/, ''), 'hex');
  const unified = unifiedAccountFromSeed(new Uint8Array(secpBytes), { pqcSecret: new Uint8Array(rawSecret) });
  const cosmos = unified.cosmos;
  const prefix = new TextEncoder().encode(`${KEY_DOMAIN}|${cosmos}|`);
  const seedInput = Buffer.concat([Buffer.from(prefix), rawSecret]);
  const seed = shake256(seedInput, 32);
  const kp = mldsa87.keygen(seed);
  const pkMatch = Buffer.from(kp.publicKey).equals(Buffer.from(unified.pqc.publicKey));
  if (!pkMatch) throw new Error('anchor: keygen(derived seed).publicKey != registered unified.pqc.publicKey — derivation WRONG, refusing to write');
  await writeA19(join(OUT_DIR, outFile), {
    secp: saved.secp,
    pqcSecret: `0x${Buffer.from(seed).toString('hex')}`,
    kemSeed: saved.kemSeed,
  }, {
    role: 'anchor', out: join(OUT_DIR, outFile), evm: unified.evm,
    qor1: hexToBech32(unified.evm, 'qor'), pqcKeyVerified: pkMatch, kemSeedBytes: 32,
  });
  console.log(JSON.stringify({ convert: 'DONE', mode: 'secp-file', outDir: OUT_DIR }));
  process.exit(0);
}

for (const role of ROLES) {
  const src = join(FILES, srcName(role));
  const saved = JSON.parse(await readFile(src, 'utf8'));
  if (!saved.mnemonic) throw new Error(`${src}: needs {mnemonic}`);
  // kemSeedHex is keeper-only: guests never receive sealed shares, so the
  // guest file has no KEM seed and the A19 file omits kemSeed (the runner
  // uses kemSeed only to open keeper envelopes).
  if (role !== 'guest' && !saved.kemSeedHex) throw new Error(`${src}: needs {mnemonic, kemSeedHex}`);
  const unified = await deriveUnifiedAccount(saved.mnemonic);
  const cosmos = unified.cosmos;
  const seed = shake256(new TextEncoder().encode(`${PQC_SEED_CONTEXT}${cosmos}|${saved.mnemonic}`), 32);
  const kp = mldsa87.keygen(seed);
  const pkMatch = Buffer.from(kp.publicKey).equals(Buffer.from(unified.pqc.publicKey));
  if (!pkMatch) throw new Error(`${role}: keygen(shake256) publicKey != registered unified.pqc.publicKey — derivation assumption WRONG, refusing to write`);
  const secp = unified.privateKey; // 0x hex, 32 bytes
  const pqcSecret = `0x${Buffer.from(seed).toString('hex')}`;
  const outJson = { secp, pqcSecret };
  let kemBytes = 0;
  if (saved.kemSeedHex) {
    outJson.kemSeed = `0x${saved.kemSeedHex.replace(/^0x/, '')}`;
    kemBytes = 32;
  }
  await mkdir(OUT_DIR, { recursive: true });
  const out = join(OUT_DIR, outName(role));
  await writeFile(out, `${JSON.stringify(outJson, null, 2)}\n`, { mode: 0o600 });
  await chmod(out, 0o600);
  console.log(JSON.stringify({
    role, out, evm: unified.evm, qor1: hexToBech32(unified.evm, 'qor'),
    pqcKeyVerified: pkMatch, kemSeedBytes: kemBytes,
  }));
}
console.log(JSON.stringify({ convert: 'DONE', roles: ROLES, outDir: OUT_DIR }));
