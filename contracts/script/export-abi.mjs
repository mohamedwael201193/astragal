// contracts/script/export-abi.mjs — gate 2.G ABI export (Builder 1).
//
//   node script/export-abi.mjs            # writes contracts/abi/*.json + FREEZE.json
//   node script/export-abi.mjs --check    # fails (exit 1) on any drift vs committed files
//
// Reads the forge artifacts in contracts/out/ and exports one JSON per
// deployed contract/library: the full ABI plus the bytecode hashes and
// runtime size, so any later change is detectable by hash. The FREEZE.json
// manifest records the source commit, the solc version and the sha256 of
// every exported ABI. After gate 2.G the ABI is frozen: any change needs a
// new SPEC.md version, new vectors, re-sync and (if already deployed) a
// re-deployment. No secrets are read or written here.
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'out');
const ABI_DIR = join(ROOT, 'abi');

// contract -> artifact file (solc output name). Libraries included: they are
// deployed bytecode too, and deploy.mjs links against these exact artifacts.
const CONTRACTS = [
  { name: 'KeeperRegistry', file: 'KeeperRegistry.sol', src: 'contracts/src/KeeperRegistry.sol' },
  { name: 'Astragal', file: 'Astragal.sol', src: 'contracts/src/Astragal.sol' },
  { name: 'AstragalSettlement', file: 'AstragalSettlement.sol', src: 'contracts/src/AstragalSettlement.sol' },
  { name: 'AstragalViews', file: 'AstragalViews.sol', src: 'contracts/src/AstragalViews.sol' },
  { name: 'AstragalRouter', file: 'AstragalRouter.sol', src: 'contracts/src/AstragalRouter.sol' },
  { name: 'AstragalRaffle', file: 'AstragalRaffle.sol', src: 'contracts/src/AstragalRaffle.sol' },
  { name: 'AstragalDice', file: 'AstragalDice.sol', src: 'contracts/src/consumers/AstragalDice.sol' },
  { name: 'ExampleCoinFlip', file: 'ExampleCoinFlip.sol', src: 'contracts/src/consumers/ExampleCoinFlip.sol' },
  { name: 'AstragalSponsor', file: 'AstragalSponsor.sol', src: 'contracts/src/AstragalSponsor.sol' },
  { name: 'RandProbe', file: 'RandProbe.sol', src: 'contracts/src/probe/RandProbe.sol' },
  { name: 'Shamir', file: 'Shamir.sol', src: 'contracts/src/libs/Shamir.sol', library: true },
  { name: 'PqLib', file: 'PqLib.sol', src: 'contracts/src/libs/PqLib.sol', library: true },
];

const sha256hex = (s) => createHash('sha256').update(s).digest('hex');
const keccakOfHex = async (hex) => {
  // keccak256 via viem (contracts/ dependency, no network use).
  const { createRequire } = await import('node:module');
  const require = createRequire(join(ROOT, 'package.json'));
  return require('viem').keccak256(hex);
};

function gitCommit() {
  try {
    return execSync('git rev-parse HEAD', { cwd: join(ROOT, '..') }).toString().trim();
  } catch {
    return 'unknown';
  }
}

function solcVersion(artifact) {
  return artifact?.metadata?.compiler?.version ?? 'unknown';
}

async function buildExports() {
  // The freeze is idempotent: once FREEZE.json exists, re-export reuses its
  // frozenAt/sourceCommit, so a fresh export is byte-identical to the
  // committed files and --check only fires on a real ABI/bytecode change.
  let frozenAt = new Date().toISOString();
  let sourceCommit = gitCommit();
  try {
    const prev = JSON.parse(await readFile(join(ABI_DIR, 'FREEZE.json'), 'utf8'));
    if (prev.frozenAt) frozenAt = prev.frozenAt;
    if (prev.sourceCommit) sourceCommit = prev.sourceCommit;
  } catch {
    // No prior freeze: stamp this run.
  }
  const files = {};
  let solc = 'unknown';
  for (const c of CONTRACTS) {
    const path = join(OUT, c.file, `${c.name}.json`);
    let artifact;
    try {
      artifact = JSON.parse(await readFile(path, 'utf8'));
    } catch {
      throw new Error(`artifact missing at ${path} — run 'forge build' in contracts/ first`);
    }
    solc = solcVersion(artifact);
    const abiJson = JSON.stringify(artifact.abi);
    const bytecode = artifact.bytecode.object.startsWith('0x')
      ? artifact.bytecode.object
      : `0x${artifact.bytecode.object}`;
    const deployed = artifact.deployedBytecode.object.startsWith('0x')
      ? artifact.deployedBytecode.object
      : `0x${artifact.deployedBytecode.object}`;
    files[c.name] = {
      contract: c.name,
      source: c.src,
      library: Boolean(c.library),
      abi: artifact.abi,
      abiSha256: sha256hex(abiJson),
      bytecodeKeccak: await keccakOfHex(bytecode),
      deployedBytecodeKeccak: await keccakOfHex(deployed),
      deployedSizeBytes: (deployed.length - 2) / 2,
      frozenAt,
      sourceCommit,
    };
  }
  const manifest = {
    gate: '2.G',
    frozenAt,
    sourceCommit,
    solc,
    optimizer: { enabled: true, runs: 200 },
    evmVersion: 'cancun',
    byteHash: 'none',
    contracts: Object.fromEntries(
      Object.entries(files).map(([name, f]) => [
        name,
        {
          abiSha256: f.abiSha256,
          deployedBytecodeKeccak: f.deployedBytecodeKeccak,
          deployedSizeBytes: f.deployedSizeBytes,
          library: f.library,
        },
      ]),
    ),
  };
  return { files, manifest };
}

async function main() {
  const check = process.argv.includes('--check');
  const { files, manifest } = await buildExports();
  if (check) {
    let drift = 0;
    for (const [name, f] of Object.entries(files)) {
      const path = join(ABI_DIR, `${name}.json`);
      let existing;
      try {
        existing = await readFile(path, 'utf8');
      } catch {
        console.error(`MISSING ${path} (run export without --check)`);
        drift++;
        continue;
      }
      if (existing !== `${JSON.stringify(f, null, 2)}\n`) {
        console.error(`DRIFT ${name}: committed ${path} != fresh export`);
        drift++;
      }
    }
    const manifestPath = join(ABI_DIR, 'FREEZE.json');
    let existingManifest;
    try {
      existingManifest = await readFile(manifestPath, 'utf8');
    } catch {
      console.error(`MISSING ${manifestPath}`);
      drift++;
    }
    if (existingManifest !== undefined && existingManifest !== `${JSON.stringify(manifest, null, 2)}\n`) {
      console.error('DRIFT FREEZE.json: committed manifest != fresh export');
      drift++;
    }
    if (drift > 0) {
      console.error(`export-abi --check FAILED: ${drift} drift(s)`);
      process.exit(1);
    }
    console.log(`export-abi --check OK: ${Object.keys(files).length} ABIs + FREEZE.json match`);
    return;
  }
  await mkdir(ABI_DIR, { recursive: true });
  for (const [name, f] of Object.entries(files)) {
    await writeFile(join(ABI_DIR, `${name}.json`), `${JSON.stringify(f, null, 2)}\n`);
    console.log(`wrote abi/${name}.json abiSha256=${f.abiSha256.slice(0, 16)}… size=${f.deployedSizeBytes}`);
  }
  await writeFile(join(ABI_DIR, 'FREEZE.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`wrote abi/FREEZE.json commit=${manifest.sourceCommit} solc=${manifest.solc}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
