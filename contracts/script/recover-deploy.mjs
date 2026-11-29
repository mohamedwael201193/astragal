// contracts/script/recover-deploy.mjs — ONE-OFF recovery (Builder 1).
//
// The first LAB deploy (2026-11-29 ~04:02 UTC) deployed all 11 contracts
// successfully, then died writing deployments/diana.json (BigInt in the
// core Params record — fixed in deploy.mjs). This script recovers that
// deployment WITHOUT redeploying: it takes the (address, deployTx) pairs
// from contracts/deployments/lab-recovery.json, re-verifies each one
// against the chain (receipt status/address/block/gas, runtime keccak
// with library-link + self-address patch + immutable masking), re-runs
// the cross-checks, and writes the same diana.json + spend.json records
// deploy.mjs would have written. Any mismatch aborts before writing.
//
//   node script/recover-deploy.mjs --env lab
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(ROOT, '..');
const require = createRequire(join(ROOT, 'package.json'));
const { createPublicClient, http, keccak256, defineChain } = require('viem');

const RPC = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const CHAIN_ID = 9800;
const VERIFY_PC = '0x0000000000000000000000000000000000000a01';
const KEYS_PC = '0x0000000000000000000000000000000000000a02';

const diana = defineChain({
  id: CHAIN_ID,
  name: 'QoreChain Diana',
  network: 'qorechain-diana',
  nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const publicClient = createPublicClient({ chain: diana, transport: http(RPC) });
const args = process.argv.slice(2);
const flag = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : null;
};
const log = (obj) => console.log(JSON.stringify({ ts: new Date().toISOString(), ...obj }));

function artifact(name, file) {
  const path = join(ROOT, 'out', file, `${name}.json`);
  const a = JSON.parse(require('node:fs').readFileSync(path, 'utf8'));
  return {
    abi: a.abi,
    deployedBytecode: a.deployedBytecode.object,
    deployedLinkReferences: a.deployedBytecode.linkReferences ?? {},
    immutableReferences: a.deployedBytecode.immutableReferences ?? {},
  };
}

function link(hex, linkRefs, libs) {
  let out = hex.startsWith('0x') ? hex.slice(2) : hex;
  for (const refs of Object.values(linkRefs)) {
    for (const [lib, positions] of Object.entries(refs)) {
      const clean = libs[lib].toLowerCase().replace(/^0x/, '');
      for (const { start } of positions) {
        const off = start * 2;
        out = out.slice(0, off) + clean + out.slice(off + 40);
      }
    }
  }
  return `0x${out}`;
}

function patchLibrarySelfAddress(hex, address) {
  const clean = address.toLowerCase().replace(/^0x/, '');
  const body = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (body.toLowerCase().startsWith(`73${'00'.repeat(20)}`)) return `0x73${clean}${body.slice(42)}`;
  return hex.startsWith('0x') ? hex : `0x${hex}`;
}

function maskImmutables(hex, immutableRefs) {
  let body = hex.startsWith('0x') ? hex.slice(2) : hex;
  for (const ranges of Object.values(immutableRefs)) {
    for (const { start, length } of ranges) {
      const off = start * 2;
      body = body.slice(0, off) + '00'.repeat(length) + body.slice(off + length * 2);
    }
  }
  return `0x${body}`;
}

const FILE_OF = {
  KeeperRegistry: 'KeeperRegistry.sol',
  Astragal: 'Astragal.sol',
  AstragalSettlement: 'AstragalSettlement.sol',
  AstragalViews: 'AstragalViews.sol',
  AstragalRouter: 'AstragalRouter.sol',
  AstragalRaffle: 'AstragalRaffle.sol',
  AstragalDice: 'AstragalDice.sol',
  ExampleCoinFlip: 'ExampleCoinFlip.sol',
  AstragalSponsor: 'AstragalSponsor.sol',
  PqLib: 'PqLib.sol',
  Shamir: 'Shamir.sol',
};

async function main() {
  const env = flag('--env');
  if (!env) throw new Error('usage: node script/recover-deploy.mjs --env lab');
  const input = JSON.parse(await readFile(join(ROOT, 'deployments', `${env}-recovery.json`), 'utf8'));
  // Libraries must be known before any contract that links them is verified,
  // regardless of the JSON key order.
  const libs = {
    ...(input.contracts.PqLib ? { PqLib: input.contracts.PqLib.address } : {}),
    ...(input.contracts.Shamir ? { Shamir: input.contracts.Shamir.address } : {}),
  };
  const deployed = {};
  let totalCost = 0n;
  for (const [name, pair] of Object.entries(input.contracts)) {
    const receipt = await publicClient.getTransactionReceipt({ hash: pair.deployTx });
    if (receipt.status !== 'success') throw new Error(`${name}: deploy tx ${pair.deployTx} not success`);
    if (receipt.contractAddress.toLowerCase() !== pair.address.toLowerCase()) {
      throw new Error(`${name}: receipt address ${receipt.contractAddress} != recorded ${pair.address}`);
    }
    if (Number(receipt.blockNumber) !== pair.block) throw new Error(`${name}: block mismatch`);
    const art = artifact(name, FILE_OF[name]);
    const code = await publicClient.getCode({ address: pair.address });
    const expected = patchLibrarySelfAddress(link(art.deployedBytecode, art.deployedLinkReferences, libs), pair.address);
    const ok = keccak256(maskImmutables(code, art.immutableReferences)) === keccak256(maskImmutables(expected, art.immutableReferences));
    log({ event: 'recover-verify', contract: name, address: pair.address, keccakMatch: ok, onchainKeccak: keccak256(code) });
    if (!ok) throw new Error(`${name}: runtime keccak mismatch`);
    const cost = receipt.gasUsed * receipt.effectiveGasPrice;
    totalCost += cost;
    deployed[name] = {
      address: pair.address,
      deployTx: pair.deployTx,
      block: Number(receipt.blockNumber),
      gasUsed: Number(receipt.gasUsed),
      costQor: (Number(cost) / 1e18).toFixed(9),
      artifactDeployedKeccak: keccak256(art.deployedBytecode),
      deployedBytecodeKeccak: keccak256(code),
      ...(input.constructorArgs?.[name] ?? {}),
    };
    if (name === 'PqLib' || name === 'Shamir') libs[name] = pair.address;
  }

  // Sponsor fund tx.
  let sponsorFund = null;
  if (input.sponsorFundTx) {
    const fr = await publicClient.getTransactionReceipt({ hash: input.sponsorFundTx.tx });
    if (fr.status !== 'success') throw new Error('sponsor fund tx not success');
    if (fr.to.toLowerCase() !== deployed.AstragalSponsor.address.toLowerCase()) throw new Error('sponsor fund went to the wrong address');
    totalCost += fr.gasUsed * fr.effectiveGasPrice;
    sponsorFund = { tx: input.sponsorFundTx.tx, block: Number(fr.blockNumber), amountQor: input.sponsorFundTx.amountQor };
  }

  // Cross-checks (Spec 7.5 step 2).
  const coreAbi = artifact('Astragal', 'Astragal.sol').abi;
  const [vpc, kpc] = await publicClient.readContract({ address: deployed.Astragal.address, abi: coreAbi, functionName: 'precompiles' });
  const regAbi = artifact('KeeperRegistry', 'KeeperRegistry.sol').abi;
  const astragalInReg = await publicClient.readContract({ address: deployed.KeeperRegistry.address, abi: regAbi, functionName: 'ASTRAGAL' });
  const n = await publicClient.readContract({ address: deployed.KeeperRegistry.address, abi: regAbi, functionName: 'N' });
  const t = await publicClient.readContract({ address: deployed.KeeperRegistry.address, abi: regAbi, functionName: 'T' });
  const a = await publicClient.readContract({ address: deployed.KeeperRegistry.address, abi: regAbi, functionName: 'A' });
  const checks = {
    precompilesLowercase: vpc.toLowerCase() === VERIFY_PC && kpc.toLowerCase() === KEYS_PC,
    registryAstragalLink: astragalInReg.toLowerCase() === deployed.Astragal.address.toLowerCase(),
    nta: `${n},${t},${a}` === '5,3,4',
  };
  log({ event: 'recover-cross-checks', ...checks });
  if (!Object.values(checks).every(Boolean)) throw new Error(`cross-checks failed: ${JSON.stringify(checks)}`);

  const outPath = join(ROOT, 'deployments', 'diana.json');
  await mkdir(join(ROOT, 'deployments'), { recursive: true });
  let all = {};
  try {
    all = JSON.parse(await readFile(outPath, 'utf8'));
  } catch {
    all = {};
  }
  const { execSync } = await import('node:child_process');
  all[env] = {
    env,
    deployedAt: input.deployedAt,
    deployer: input.deployer,
    chainId: CHAIN_ID,
    rpc: RPC,
    explorer: 'https://explore.qore.network',
    sourceCommit: execSync('git rev-parse HEAD', { cwd: REPO }).toString().trim(),
    recovered: true,
    recoveryNote: 'Deploy txs succeeded 2026-11-29 ~04:02 UTC; diana.json write died on a BigInt (fixed in deploy.mjs). This record was rebuilt from chain state, not from the log.',
    contracts: deployed,
    libraries: libs,
    sponsorFund,
    totalDeployCostQor: (Number(totalCost) / 1e18).toFixed(9),
    crossChecks: checks,
  };
  await writeFile(outPath, `${JSON.stringify(all, null, 2)}\n`);
  log({ event: 'recover-recorded', file: outPath, env, totalDeployCostQor: all[env].totalDeployCostQor });

  const spendPath = join(REPO, 'ops', 'spend.json');
  const spend = JSON.parse(await readFile(spendPath, 'utf8'));
  spend.entries.push({
    probe: `P6-deploy-${env}`,
    purpose: `phase6-deploy-${env}`,
    txs: Object.values(deployed).map((d) => d.deployTx),
    ...(sponsorFund ? { sponsorFundTx: sponsorFund.tx } : {}),
    costQor: parseFloat(all[env].totalDeployCostQor),
    at: new Date().toISOString(),
  });
  spend.totalDrawnQor = Math.round((parseFloat(spend.totalDrawnQor) + parseFloat(all[env].totalDeployCostQor)) * 1e12) / 1e12;
  await writeFile(spendPath, `${JSON.stringify(spend, null, 2)}\n`);
  log({ event: 'recover-spend', totalDrawnQor: spend.totalDrawnQor, capQor: spend.spendCapQor });
}

main().catch((e) => {
  console.error(e.stack ?? e.message);
  process.exit(1);
});
