// Flatten the audited contracts into single files for QCAI Stage 1 and
// verify the flattened build equals the Foundry build (gate 3.G).
//   node contracts/script/flatten.mjs [--out <dir>] [--check] [--on-chain]
//
// Two files (Stage 1 takes one file at a time; consumers + Sponsor are
// Stage 1b):
//   Astragal.flat.sol           — core stack (plan ORDER + the P7 split
//                                 additions: IAstragalViews, AstragalSettlement,
//                                 AstragalViews)
//   AstragalConsumers.flat.sol  — Router / Raffle / Dice / CoinFlip / Sponsor
//                                 (+ the bases they need)
// Probe contracts (RandProbe, SizeProbe) are NOT flattened: they are test
// harnesses, not audit surface.
//
// Method: strip `import`, `pragma solidity` and SPDX lines from each source,
// concatenate in dependency order (asserted: every import resolves to a
// file earlier in the same flat file), emit one SPDX + one pragma, compile
// with the repo's exact settings (solc 0.8.28, cancun, optimizer 200 runs,
// metadata-hash none) and compare each contract's RUNTIME bytecode against
// the Foundry artifact. Library-link placeholders differ between the two
// builds (they embed the source PATH hash), so placeholders are normalized
// to zeros on both sides before comparing — positions must still match.
// --on-chain additionally compares the flat runtime against the LIVE
// on-chain code (contracts/deployments/diana.json), applying the same
// masking the deploy verifier uses: library placeholders are replaced with
// the deployed library addresses, the library self-address patch is applied
// (PUSH20 + 20 zero bytes -> the library's own address), and immutable
// ranges (from the artifact's immutableReferences) are masked on both sides.
//
// QCAI Stage 1 runs on the dashboard (https://dashboard.qorechain.io) with
// these flat files; triage goes in docs/AUDIT.md with a regression test per
// fix (see the plan, Phase 3 step 9).
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import { dirname, join, resolve, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const { createPublicClient, http, defineChain, keccak256, stringToHex } = require('viem');

const SOLC = join(process.env.HOME ?? '~', '.svm', '0.8.28', 'solc-0.8.28');
const SRC = join(ROOT, 'src');
const OUT = join(ROOT, 'out');
const RPC = 'https://evm-testnet.qore.host';

const execFileP = promisify(execFile);
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const has = (n) => args.includes(n);
const keccak = (hex) => keccak256(`0x${hex.replace(/^0x/, '')}`);

// Dependency order. Every file's imports must resolve to files earlier in
// the same list (asserted below).
const MAIN = [
  'src/libs/Domains.sol',
  'src/libs/PqLib.sol',
  'src/libs/Shamir.sol',
  'src/interfaces/IAstragal.sol',
  'src/interfaces/IAstragalViews.sol',
  'src/PqBase.sol',
  'src/KeeperRegistry.sol',
  'src/AstragalSettlement.sol',
  'src/Astragal.sol',
  'src/AstragalViews.sol',
];
const CONSUMERS = [
  'src/libs/Domains.sol',
  'src/libs/PqLib.sol',
  'src/interfaces/IAstragal.sol',
  'src/interfaces/IAstragalViews.sol',
  'src/PqBase.sol',
  'src/consumers/AstragalConsumerBase.sol',
  'src/consumers/AstragalDice.sol',
  'src/consumers/ExampleCoinFlip.sol',
  'src/AstragalRouter.sol',
  'src/AstragalRaffle.sol',
  'src/AstragalSponsor.sol',
];

// solc appends a CBOR metadata trailer even with --metadata-hash none
// (a 10-byte {"solc": "0.8.28"} map + 2-byte length); Foundry's
// cbor_metadata=false strips the whole trailer. Strip it from the solc
// side before comparing, or every contract mismatches by 12 bytes.
function stripMetadata(hex) {
  if (hex.length < 4) return hex;
  const len = parseInt(hex.slice(-4), 16);
  if (len <= 0 || (len + 2) * 2 > hex.length) return hex;
  const cbor = hex.slice(-(len + 2) * 2, -4);
  if (!/^(a1|a2)/.test(cbor) || !cbor.includes('736f6c63')) return hex;
  let cut = (len + 2) * 2;
  // solc separates the trailer with a 0xfe byte on some contracts (e.g.
  // Domains, Astragal); Foundry's cbor_metadata=false strips that too.
  if (hex.slice(-cut - 2, -cut) === 'fe') cut += 2;
  return hex.slice(0, -cut);
}

const PLACEHOLDER = /__\$[0-9a-fA-F]{34}\$__/g;
const normPlaceholders = (hex) => hex.replace(PLACEHOLDER, `__$${'0'.repeat(34)}$__`);
const strip0x = (s) => s.replace(/^0x/, '');

function stripFile(text) {
  return text
    .split('\n')
    .filter((l) => !/^\s*import\s/.test(l) && !/^\s*pragma solidity/.test(l) && !/SPDX-License-Identifier/.test(l))
    .join('\n')
    .trim();
}

async function buildFlat(files, outPath) {
  const seen = new Set();
  const parts = [];
  for (const rel of files) {
    const text = await readFile(join(ROOT, rel), 'utf8');
    for (const m of text.matchAll(/^\s*import\s+(?:\{[^}]*\}\s+from\s+)?["']([^"']+)["'];/gm)) {
      const dep = m[1];
      if (!dep.startsWith('.')) throw new Error(`${rel}: non-relative import ${dep} — flattening cannot resolve it`);
      // Relative import resolution (posix semantics; stays relative).
      const depNorm = `src/${posix.join(posix.dirname(rel.replace(/^src\//, '')), dep)}`;
      if (!seen.has(depNorm)) throw new Error(`${rel}: import ${dep} resolves to ${depNorm}, which is not earlier in this flat file`);
    }
    seen.add(rel);
    parts.push(`// ---- ${rel} ----\n${stripFile(text)}`);
  }
  const header = `// SPDX-License-Identifier: MIT\n// Generated by contracts/script/flatten.mjs — DO NOT EDIT.\n// Flattened from (in order):\n${files.map((f) => `//   ${f}`).join('\n')}\n// Imports, per-file pragmas and SPDX lines stripped; one pragma below.\n// Compile with: solc 0.8.28 --optimize --optimize-runs 200 --evm-version cancun --metadata-hash none\npragma solidity 0.8.28;\n`;
  return `${header}\n${parts.join('\n\n')}\n`;
}

async function compileFlat(flatPath) {
  const { stdout } = await execFileP(SOLC, [
    '--optimize', '--optimize-runs', '200',
    '--evm-version', 'cancun', '--metadata-hash', 'none',
    '--combined-json', 'bin,bin-runtime',
    flatPath,
  ], { maxBuffer: 64 * 1024 * 1024 });
  const j = JSON.parse(stdout);
  if (j.errors) {
    const fatal = j.errors.filter((e) => e.severity === 'error');
    if (fatal.length) throw new Error(`solc errors in ${flatPath}:\n${fatal.map((e) => e.formattedMessage ?? e.message).join('\n')}`);
  }
  const out = {};
  for (const [key, v] of Object.entries(j.contracts ?? {})) {
    const name = key.split(':').pop();
    out[name] = { bin: v.bin ?? '', binRuntime: v['bin-runtime'] ?? '' };
  }
  return out;
}

async function artifactRuntime(name) {
  // Foundry artifact: out/<Contract>.sol/<Contract>.json
  const dir = join(OUT, `${name}.sol`);
  let names;
  try { names = await readdir(dir); } catch { return null; }
  const file = names.find((n) => n === `${name}.json`);
  if (!file) return null;
  const art = JSON.parse(await readFile(join(dir, file), 'utf8'));
  return {
    runtime: strip0x(art.deployedBytecode?.object ?? ''),
    creation: strip0x(art.bytecode?.object ?? ''),
    immutableRefs: art.deployedBytecode?.immutableReferences ?? {},
    linkRefs: art.deployedBytecode?.linkReferences ?? {},
  };
}

async function main() {
  const outDir = resolve(flag('--out') ?? join(ROOT, 'flat'));
  const check = has('--check');
  const onChain = has('--on-chain');
  await mkdir(outDir, { recursive: true });
  const sets = [
    { name: 'Astragal.flat.sol', files: MAIN },
    { name: 'AstragalConsumers.flat.sol', files: CONSUMERS },
  ];
  let failures = 0;
  for (const set of sets) {
    const text = await buildFlat(set.files, join(outDir, set.name));
    const outPath = join(outDir, set.name);
    if (check) {
      const existing = await readFile(outPath, 'utf8').catch(() => null);
      if (existing !== text) {
        console.error(`FLATTEN-DRIFT ${set.name}: regenerate with: node contracts/script/flatten.mjs`);
        failures++;
        continue;
      }
      console.log(`FLATTEN-OK ${set.name}: on disk matches regenerated source`);
    } else {
      await writeFile(outPath, text);
      console.log(`FLATTEN-WROTE ${outPath} (${text.length} bytes, ${set.files.length} sources)`);
    }
    const compiled = await compileFlat(outPath);
    console.log(`FLATTEN-COMPILED ${set.name}: ${Object.keys(compiled).length} contracts (solc 0.8.28, cancun, opt 200, metadata-hash none)`);
    for (const [name, c] of Object.entries(compiled)) {
      const art = await artifactRuntime(name);
      if (!art) { console.log(`  ${name}: no Foundry artifact — skipped`); continue; }
      // Empty runtime is CORRECT for interfaces / abstract contracts.
      // Creation code is NOT compared: its init code embeds the runtime
      // size, which differs by the trailer bytes (see header note).
      const flatRt = normPlaceholders(stripMetadata(c.binRuntime));
      const artRt = normPlaceholders(art.runtime);
      const match = flatRt === artRt;
      console.log(`  ${name}: runtime ${match ? 'MATCH' : 'MISMATCH'} (${(flatRt.length / 2).toLocaleString()} B, keccak ${keccak(flatRt).slice(0, 18)}…)`);
      if (!match) failures++;
    }
  }
  if (onChain) {
    const diana = defineChain({ id: 9800, name: 'Diana', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
    const pc = createPublicClient({ chain: diana, transport: http(RPC) });
    const dep = JSON.parse(await readFile(join(ROOT, 'deployments', 'diana.json'), 'utf8'));
    const liveContracts = dep.live?.contracts ?? {};
    const liveLibs = dep.live?.libraries ?? {};
    const flatMain = await compileFlat(join(outDir, 'Astragal.flat.sol'));
    const flatCons = await compileFlat(join(outDir, 'AstragalConsumers.flat.sol'));
    const flatAll = { ...flatMain, ...flatCons };
    // Library-link placeholders embed keccak256("<sourceUnit>:<LibName>")[0:34].
    // The source unit is the path as solc saw it: the ORIGINAL src path in
    // the Foundry artifact, the FLAT file's absolute path in the flat build.
    // Map every candidate placeholder to its LIVE deployed address; anything
    // left unreplaced is a hard failure (an unreplaced '__$' silently
    // truncates Buffer.from(hex) and corrupts the comparison).
    const libSrc = { PqLib: 'src/libs/PqLib.sol', Shamir: 'src/libs/Shamir.sol' };
    const placeholderToAddr = {};
    for (const [libName, srcPath] of Object.entries(libSrc)) {
      const addr = liveLibs[libName];
      if (!addr) continue;
      // solc names the source unit by the path RELATIVE to the CWD it was
      // invoked from (base-path = cwd), so the flat file's placeholder uses
      // the cwd-relative path, not the absolute one.
      for (const unit of [srcPath, join(outDir, 'Astragal.flat.sol'), join(outDir, 'AstragalConsumers.flat.sol'), relative(process.cwd(), join(outDir, 'Astragal.flat.sol')), relative(process.cwd(), join(outDir, 'AstragalConsumers.flat.sol'))]) {
        const ph = `__$${keccak256(stringToHex(`${unit}:${libName}`)).slice(2, 36)}$__`;
        placeholderToAddr[ph] = addr.slice(2).toLowerCase();
      }
    }
    for (const [name, entry] of Object.entries(liveContracts)) {
      const addr = entry?.address;
      if (!addr) continue;
      const flat = flatAll[name];
      if (!flat) { console.log(`  ON-CHAIN ${name}: not in a flat file — skipped`); continue; }
      const art = await artifactRuntime(name);
      if (!art) continue;
      const onChainCode = strip0x(await pc.getCode({ address: addr }));
      // Start from the flat runtime: replace each library placeholder with
      // the deployed library address (on-chain code is linked).
      let expected = stripMetadata(flat.binRuntime);
      for (const [ph, libAddr] of Object.entries(placeholderToAddr)) {
        expected = expected.split(ph).join(libAddr);
      }
      if (expected.includes('__$')) throw new Error(`${name}: unreplaced library placeholder in flat runtime — add its source unit to the placeholder map`);
      if (Buffer.from(expected, 'hex').length * 2 !== expected.length) throw new Error(`${name}: flat runtime is not clean hex after placeholder replacement`);
      // Library self-address patch: a library's runtime starts with PUSH20
      // + 20 zero bytes; on-chain it holds the library's own address.
      if ((name === 'PqLib' || name === 'Shamir') && expected.startsWith('73' + '00'.repeat(20))) {
        expected = `73${addr.slice(2).toLowerCase()}${expected.slice(2 + 40)}`;
      }
      // Mask immutable ranges (artifact immutableReferences) on both sides.
      const mask = (hex) => {
        const buf = Buffer.from(hex, 'hex');
        for (const refs of Object.values(art.immutableRefs ?? {})) {
          for (const r of refs) buf.fill(0, r.start, r.start + r.length);
        }
        return buf.toString('hex');
      };
      if (process.env.FLATTEN_DEBUG) console.log(`  DEBUG ${name}: expected ${(expected.length / 2).toLocaleString()} B, onChain ${(onChainCode.length / 2).toLocaleString()} B, refs ${Object.keys(art.immutableRefs ?? {}).length}`);
      const match = mask(expected) === mask(onChainCode) && onChainCode.length > 0;
      console.log(`  ON-CHAIN ${name} ${addr}: ${match ? 'MATCH' : 'MISMATCH'} (${(onChainCode.length / 2).toLocaleString()} B on chain)`);
      if (!match) failures++;
    }
  }
  if (failures) { console.error(`FLATTEN-FAIL: ${failures} mismatch(es)`); process.exit(1); }
  console.log('FLATTEN-PASS: flattened build equals the Foundry build (runtime bytecode, placeholders normalized)' + (onChain ? ' and the LIVE on-chain code' : ''));
}

main().catch((e) => { console.error(e); process.exit(1); });
