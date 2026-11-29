// contracts/script/size-check.mjs — gate 2.G size gate (Builder 1).
//
//   node script/size-check.mjs
//
// Fails (exit 1) if any deployed contract runtime exceeds the 24,576-byte
// EIP-170 limit P7 proved Diana enforces at execution (two mined 29,032 B
// creations reverted at 7M/8M gas; see docs/PROBES.md P7). Reads the forge
// artifacts in contracts/out/. No secrets, no network.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'out');
const LIMIT = 24576;

const CONTRACTS = [
  'KeeperRegistry',
  'Astragal',
  'AstragalSettlement',
  'AstragalViews',
  'AstragalRouter',
  'AstragalRaffle',
  'AstragalDice',
  'ExampleCoinFlip',
  'AstragalSponsor',
  'RandProbe',
  'Shamir',
  'PqLib',
];

async function main() {
  let failed = 0;
  for (const name of CONTRACTS) {
    const path = join(OUT, `${name}.sol`, `${name}.json`);
    let artifact;
    try {
      artifact = JSON.parse(await readFile(path, 'utf8'));
    } catch {
      console.error(`MISSING artifact ${path} — run 'forge build' first`);
      failed++;
      continue;
    }
    const size = (artifact.deployedBytecode.object.length - 2) / 2;
    const ok = size <= LIMIT;
    if (!ok) failed++;
    console.log(`${ok ? 'OK  ' : 'OVER'} ${name.padEnd(20)} ${String(size).padStart(6)} B (limit ${LIMIT}, margin ${LIMIT - size})`);
  }
  if (failed > 0) {
    console.error(`size-check FAILED: ${failed} contract(s) over the limit`);
    process.exit(1);
  }
  console.log(`size-check OK: all ${CONTRACTS.length} runtimes <= ${LIMIT} B`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
