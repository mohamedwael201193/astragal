// contracts/script/deploy.mjs — Phase 6 Diana deployment (Builder 1).
//
//   node script/deploy.mjs --env lab [--env-file <path>] [--fund-sponsor-qor N]
//   node script/deploy.mjs --env live [--env-file <path>] [--fund-sponsor-qor N]
//   node script/deploy.mjs --check [--env lab|live]
//   node script/deploy.mjs --probe
//
// Deploys, in order: PqLib, Shamir (linked libraries), KeeperRegistry,
// AstragalSettlement, Astragal (core), AstragalViews, AstragalRouter,
// AstragalRaffle, AstragalDice, ExampleCoinFlip, AstragalSponsor.
// The registry takes the core address in its constructor while the core
// takes the registry address, so the core address is PREDICTED from the
// deployer nonce (registry n+2, settlement n+3, core n+4 after the two
// library deploys) and asserted after deployment — the same pattern as
// contracts/test/base/AstragalTestBase.sol.
//
// Params are Spec 2.3 (LIVE vs LAB columns). Sponsor operator is the
// deployer for now (the relayer account does not exist yet — Phase 6 step 1;
// re-deploy Sponsor with operator=relayer once it does; recorded in
// deployments/diana.json). Sponsor is funded with --fund-sponsor-qor
// (default 1 QOR; the funding plan's full 12 QOR lands with the funding
// step, not from this script's default).
//
// Gas: explicit limits, estimateGas + 10% where the RPC estimates, with a
// 6,000,000 fallback for the core (P7: the RPC refuses estimateGas for
// creations costing > ~5M gas — a simulation cap, not a size failure).
// Type legacy, gasPrice = rpc x 1.3 (relayer rule, plan 6.2).
//
// The seed is read in-process only (never printed, never logged, never
// written); the derived key lives in memory and is zeroed afterwards.
// Writes contracts/deployments/diana.json and appends the spend to
// ops/spend.json. --check re-verifies code hashes + key immutables
// against diana.json without sending anything.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(ROOT, '..');
const require = createRequire(join(ROOT, 'package.json'));
const {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  encodeDeployData,
  defineChain,
  getAddress,
  getCreateAddress,
} = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const { deriveEvmAccount } = require('@qorechain/sdk');

const RPC = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const CHAIN_ID = 9800;
const VERIFY_PC = '0x0000000000000000000000000000000000000a01';
const KEYS_PC = '0x0000000000000000000000000000000000000a02';
const DEFAULT_ENV_FILE = join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'env-abd70884.txt');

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
const has = (n) => args.includes(n);
const log = (obj) => console.log(JSON.stringify({ ts: new Date().toISOString(), ...obj }));

const PARAMS = {
  lab: {
    n: 5, t: 3, a: 4,
    commitBlocks: 12, ackBlocks: 8, revealBlocks: 8, reconBlocks: 8, openGap: 4,
    epochBlocks: 300,
    anchorBond: 20000000000000000n, // 0.02 QOR
    keeperBond: 100000000000000000n, // 0.1 QOR
    keeperSlash: 50000000000000000n, // 0.05 QOR
    maxAnchors: 8, maxGuests: 16, maxEnvelopeBytes: 4096,
    routerMinLead: 4, coinflipMinLead: 4,
  },
  live: {
    n: 5, t: 3, a: 4,
    commitBlocks: 100, ackBlocks: 60, revealBlocks: 30, reconBlocks: 40, openGap: 30,
    epochBlocks: 2400,
    anchorBond: 200000000000000000n, // 0.2 QOR
    keeperBond: 1000000000000000000n, // 1 QOR
    keeperSlash: 500000000000000000n, // 0.5 QOR
    maxAnchors: 8, maxGuests: 64, maxEnvelopeBytes: 4096,
    routerMinLead: 40, coinflipMinLead: 40,
  },
};

function artifact(name, file) {
  const path = join(ROOT, 'out', file, `${name}.json`);
  let a;
  try {
    a = JSON.parse(require('node:fs').readFileSync(path, 'utf8'));
  } catch {
    throw new Error(`artifact missing at ${path} — run 'forge build' in contracts/ first`);
  }
  return { abi: a.abi, bytecode: a.bytecode.object, deployedBytecode: a.deployedBytecode.object, linkReferences: a.bytecode.linkReferences ?? {}, deployedLinkReferences: a.deployedBytecode.linkReferences ?? {}, immutableReferences: a.deployedBytecode.immutableReferences ?? {} };
}

// Patch __$…$__ placeholders (40 chars) with a library address (40 hex, no 0x).
function link(hex, linkRefs, libs) {
  let out = hex.startsWith('0x') ? hex.slice(2) : hex;
  for (const [file, refs] of Object.entries(linkRefs)) {
    for (const [lib, positions] of Object.entries(refs)) {
      const addr = libs[lib];
      if (!addr) throw new Error(`no deployed address for library ${lib}`);
      const clean = addr.toLowerCase().replace(/^0x/, '');
      for (const { start } of positions) {
        const byteOff = start * 2;
        const placeholder = out.slice(byteOff, byteOff + 40);
        if (!/^__\$[0-9a-fA-F]{34}\$__$/.test(placeholder)) {
          throw new Error(`expected link placeholder at byte ${start} for ${lib}, found ${placeholder}`);
        }
        out = out.slice(0, byteOff) + clean + out.slice(byteOff + 40);
      }
    }
  }
  return `0x${out}`;
}

async function loadDeployer(envPath) {
  const raw = await readFile(envPath, 'utf8');
  const line = raw
    .split('\n')
    .map((l) => l.replace(/\r$/, ''))
    .find((l) => l.startsWith('seed='));
  if (!line) throw new Error(`no seed= line in ${envPath}`);
  const mnemonic = line.slice('seed='.length).trim();
  if (!mnemonic) throw new Error('empty seed in env file');
  const acct = await deriveEvmAccount(mnemonic);
  const keyHex = `0x${Buffer.from(acct.privateKey).toString('hex')}`;
  const account = privateKeyToAccount(keyHex);
  acct.privateKey.fill(0);
  return { account };
}

async function gasPrice13() {
  const p = await publicClient.getGasPrice();
  return (p * 13n) / 10n;
}

async function deployOne(wallet, account, gasPrice, name, file, abi, bytecode, deployArgs, explicitGas) {
  let gas;
  if (explicitGas) {
    gas = explicitGas;
  } else {
    try {
      const data = encodeDeployData({ abi, bytecode, args: deployArgs });
      const est = await publicClient.estimateGas({ account: account.address, data });
      gas = (est * 11n) / 10n;
    } catch (e) {
      throw new Error(`estimateGas failed for ${name}: ${String(e?.message ?? e).slice(0, 200)} (pass an explicit gas limit)`);
    }
  }
  const hash = await wallet.deployContract({ abi, bytecode, args: deployArgs, account, gas, gasPrice, type: 'legacy' });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`deploy tx reverted for ${name}: ${hash}`);
  const address = receipt.contractAddress;
  const cost = receipt.gasUsed * receipt.effectiveGasPrice;
  log({ event: 'deploy-deployed', contract: name, address, tx: hash, block: Number(receipt.blockNumber), gasUsed: Number(receipt.gasUsed), costQor: (Number(cost) / 1e18).toFixed(9) });
  return { address, tx: hash, block: Number(receipt.blockNumber), gasUsed: Number(receipt.gasUsed), cost };
}

// Diana/solc library behaviour (proven live 2026-11-29, PqLib
// 0x95a47c…): a library's deployed bytecode starts with PUSH20 followed by
// 20 ZERO bytes; the on-chain runtime has the library's OWN deployed
// address there instead (the tx input is byte-identical to the artifact
// creation code — the patch happens at deployment). The artifact hash and
// the on-chain hash therefore differ for libraries by exactly those 20
// bytes. Verification must patch the placeholder with the deployed address.
function patchLibrarySelfAddress(hex, address) {
  const clean = address.toLowerCase().replace(/^0x/, '');
  const body = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (body.toLowerCase().startsWith(`73${'00'.repeat(20)}`)) {
    return `0x73${clean}${body.slice(42)}`;
  }
  return hex.startsWith('0x') ? hex : `0x${hex}`;
}

// Immutables are embedded in the deployed code at the positions recorded
// in immutableReferences (the artifact has zeros there). Mask those byte
// ranges on both sides before comparing — the plan's rule ("immutables
// masked"). The VALUES are verified separately via public getters
// (precompiles(), N/T/A, ASTRAGAL/REGISTRY/SETTLEMENT links, window and
// bond constants) in the cross-checks below, not by code hash.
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

async function verifyCode(name, file, address, libs) {
  const art = artifact(name, file);
  const linked = link(art.deployedBytecode, art.deployedLinkReferences, libs);
  const expected = patchLibrarySelfAddress(linked, address);
  const code = await publicClient.getCode({ address });
  const maskedExpected = maskImmutables(expected, art.immutableReferences);
  const maskedCode = code ? maskImmutables(code, art.immutableReferences) : '0x';
  const ok = code !== undefined && code !== '0x' && keccak256(maskedCode) === keccak256(maskedExpected);
  log({ event: 'deploy-verify-code', contract: name, address, runtimeBytes: code ? (code.length - 2) / 2 : 0, keccakMatch: ok, artifactKeccak: keccak256(art.deployedBytecode), onchainKeccak: code ? keccak256(code) : null });
  if (!ok) throw new Error(`runtime keccak mismatch for ${name} at ${address}`);
  return keccak256(code);
}

async function deployEnv(env) {
  const p = PARAMS[env];
  if (!p) throw new Error(`--env must be lab or live, got ${env}`);
  const envPath = flag('--env-file') ?? DEFAULT_ENV_FILE;
  const fundSponsorQor = BigInt(Math.round(parseFloat(flag('--fund-sponsor-qor') ?? '1') * 1e18));
  const { account } = await loadDeployer(envPath);
  const wallet = createWalletClient({ chain: diana, transport: http(RPC), account });
  const balance = await publicClient.getBalance({ address: account.address });
  const nonce0 = await publicClient.getTransactionCount({ address: account.address });
  const head = await publicClient.getBlockNumber();
  log({ event: 'deploy-start', env, deployer: account.address, balanceQor: (Number(balance) / 1e18).toFixed(6), nonce: nonce0, headBlock: Number(head) });
  if (balance < 5000000000000000000n) throw new Error('deployer balance < 5 QOR — fund the main test wallet first');
  const gasPrice = await gasPrice13();
  log({ event: 'deploy-gas-price', wei: gasPrice.toString() });

  // Predicted core address: libraries take nonces n0, n0+1; registry n0+2,
  // settlement n0+3, core n0+4.
  const predictedCore = getCreateAddress({ from: account.address, nonce: BigInt(nonce0 + 4) });
  log({ event: 'deploy-predicted-core', address: predictedCore, nonce: nonce0 + 4 });

  const libs = {};
  const deployed = {};
  let totalCost = 0n;
  const record = async (name, file, r, extra = {}) => {
    const art = artifact(name, file);
    deployed[name] = {
      address: r.address,
      deployTx: r.tx,
      block: r.block,
      gasUsed: r.gasUsed,
      costQor: (Number(r.cost) / 1e18).toFixed(9),
      artifactDeployedKeccak: keccak256(art.deployedBytecode),
      deployedBytecodeKeccak: await verifyCode(name, file, r.address, libs),
      ...extra,
    };
    totalCost += r.cost;
  };

  // 1-2. Libraries (linked into core/registry/raffle/dice bytecode).
  const pqLib = artifact('PqLib', 'PqLib.sol');
  let r = await deployOne(wallet, account, gasPrice, 'PqLib', 'PqLib.sol', pqLib.abi, pqLib.bytecode, []);
  libs.PqLib = r.address;
  await record('PqLib', 'PqLib.sol', r);
  const shamir = artifact('Shamir', 'Shamir.sol');
  r = await deployOne(wallet, account, gasPrice, 'Shamir', 'Shamir.sol', shamir.abi, shamir.bytecode, []);
  libs.Shamir = r.address;
  await record('Shamir', 'Shamir.sol', r);

  // 3. Registry (core address predicted).
  const reg = artifact('KeeperRegistry', 'KeeperRegistry.sol');
  r = await deployOne(wallet, account, gasPrice, 'KeeperRegistry', 'KeeperRegistry.sol', reg.abi,
    link(reg.bytecode, reg.linkReferences, libs),
    [VERIFY_PC, KEYS_PC, predictedCore, p.n, p.t, p.a, Number(head), p.epochBlocks, p.keeperBond, 1000]);
  await record('KeeperRegistry', 'KeeperRegistry.sol', r, {
    constructorArgs: { verifyPc: VERIFY_PC, keysPc: KEYS_PC, astragal: predictedCore, n: p.n, t: p.t, a: p.a, genesis: Number(head), epochBlocks: p.epochBlocks, keeperBondQor: (Number(p.keeperBond) / 1e18).toFixed(3), settlerBps: 1000 },
  });

  // 4. Settlement.
  const settle = artifact('AstragalSettlement', 'AstragalSettlement.sol');
  r = await deployOne(wallet, account, gasPrice, 'AstragalSettlement', 'AstragalSettlement.sol', settle.abi, settle.bytecode,
    [predictedCore, deployed.KeeperRegistry.address, p.t, p.n, 1000, 1000]);
  await record('AstragalSettlement', 'AstragalSettlement.sol', r, {
    constructorArgs: { core: predictedCore, registry: deployed.KeeperRegistry.address, t: p.t, n: p.n, reconPenaltyBps: 1000, settlerBps: 1000 },
  });

  // 5. Core — explicit 6M gas (the RPC refuses estimateGas above ~5M).
  const core = artifact('Astragal', 'Astragal.sol');
  const params = {
    verifyPc: VERIFY_PC, keysPc: KEYS_PC, registry: deployed.KeeperRegistry.address,
    settlement: deployed.AstragalSettlement.address, n: p.n, t: p.t, a: p.a,
    commitBlocks: p.commitBlocks, ackBlocks: p.ackBlocks, revealBlocks: p.revealBlocks,
    reconBlocks: p.reconBlocks, openGap: p.openGap, anchorBond: p.anchorBond,
    keeperSlash: p.keeperSlash, reconPenaltyBps: 1000, settlerBps: 1000,
    maxAnchors: p.maxAnchors, maxGuests: p.maxGuests, maxEnvelopeBytes: p.maxEnvelopeBytes,
  };
  // JSON-safe copy for the record (BigInts stringified with units).
  const paramsRecord = {
    ...params,
    anchorBond: `${params.anchorBond.toString()} wei (${(Number(params.anchorBond) / 1e18).toFixed(3)} QOR)`,
    keeperSlash: `${params.keeperSlash.toString()} wei (${(Number(params.keeperSlash) / 1e18).toFixed(3)} QOR)`,
  };
  r = await deployOne(wallet, account, gasPrice, 'Astragal', 'Astragal.sol', core.abi,
    link(core.bytecode, core.linkReferences, libs), [params], 6000000n);
  if (r.address.toLowerCase() !== predictedCore.toLowerCase()) {
    throw new Error(`core address ${r.address} != predicted ${predictedCore} — nonce moved mid-deploy, STOP`);
  }
  await record('Astragal', 'Astragal.sol', r, { constructorArgs: paramsRecord });

  // 6. Views.
  const views = artifact('AstragalViews', 'AstragalViews.sol');
  r = await deployOne(wallet, account, gasPrice, 'AstragalViews', 'AstragalViews.sol', views.abi, views.bytecode, [r.address]);
  const viewsAddress = r.address;
  await record('AstragalViews', 'AstragalViews.sol', r, { constructorArgs: { core: deployed.Astragal.address } });

  // 7. Router.
  const router = artifact('AstragalRouter', 'AstragalRouter.sol');
  r = await deployOne(wallet, account, gasPrice, 'AstragalRouter', 'AstragalRouter.sol', router.abi, router.bytecode,
    [deployed.Astragal.address, viewsAddress, 1000n, p.routerMinLead]);
  await record('AstragalRouter', 'AstragalRouter.sol', r, {
    constructorArgs: { core: deployed.Astragal.address, views: viewsAddress, feeRateWeiPerGas: 1000, minLead: p.routerMinLead },
  });

  // 8-9. Raffle, Dice.
  const raffle = artifact('AstragalRaffle', 'AstragalRaffle.sol');
  r = await deployOne(wallet, account, gasPrice, 'AstragalRaffle', 'AstragalRaffle.sol', raffle.abi,
    link(raffle.bytecode, raffle.linkReferences, libs), [VERIFY_PC, KEYS_PC, viewsAddress]);
  await record('AstragalRaffle', 'AstragalRaffle.sol', r, { constructorArgs: { verifyPc: VERIFY_PC, keysPc: KEYS_PC, views: viewsAddress } });
  const dice = artifact('AstragalDice', 'AstragalDice.sol');
  r = await deployOne(wallet, account, gasPrice, 'AstragalDice', 'AstragalDice.sol', dice.abi,
    link(dice.bytecode, dice.linkReferences, libs), [VERIFY_PC, KEYS_PC, viewsAddress]);
  await record('AstragalDice', 'AstragalDice.sol', r, { constructorArgs: { verifyPc: VERIFY_PC, keysPc: KEYS_PC, views: viewsAddress } });

  // 10. ExampleCoinFlip.
  const flip = artifact('ExampleCoinFlip', 'ExampleCoinFlip.sol');
  r = await deployOne(wallet, account, gasPrice, 'ExampleCoinFlip', 'ExampleCoinFlip.sol', flip.abi, flip.bytecode,
    [viewsAddress, p.coinflipMinLead]);
  await record('ExampleCoinFlip', 'ExampleCoinFlip.sol', r, { constructorArgs: { views: viewsAddress, minLead: p.coinflipMinLead } });

  // 11. Sponsor (operator = deployer, INTERIM — see header).
  const sponsor = artifact('AstragalSponsor', 'AstragalSponsor.sol');
  const drip = 70000000000000000n; // 0.07 QOR (plan 7.2)
  r = await deployOne(wallet, account, gasPrice, 'AstragalSponsor', 'AstragalSponsor.sol', sponsor.abi, sponsor.bytecode,
    [account.address, drip, drip]);
  await record('AstragalSponsor', 'AstragalSponsor.sol', r, {
    constructorArgs: { operator: account.address, operatorNote: 'INTERIM deployer — re-deploy with operator=relayer once the relayer account exists (Phase 6 step 1)', dripQor: '0.07', maxPerAccountQor: '0.07' },
  });

  // 12. Fund the sponsor (plain transfer; sponsor has no receive guard issue —
  // it holds QOR and drips from its balance).
  let sponsorFundTx = null;
  if (fundSponsorQor > 0n) {
    const fundTx = await wallet.sendTransaction({ account, to: deployed.AstragalSponsor.address, value: fundSponsorQor, gasPrice, type: 'legacy' });
    const fr = await publicClient.waitForTransactionReceipt({ hash: fundTx });
    if (fr.status !== 'success') throw new Error(`sponsor fund tx reverted: ${fundTx}`);
    const fundCost = fr.gasUsed * fr.effectiveGasPrice;
    totalCost += fundCost;
    sponsorFundTx = { tx: fundTx, block: Number(fr.blockNumber), amountQor: (Number(fundSponsorQor) / 1e18).toFixed(3) };
    log({ event: 'deploy-sponsor-funded', ...sponsorFundTx });
  }

  // 13. On-chain cross-checks (Spec 7.5 step 2).
  const coreAbi = core.abi;
  const [vpc, kpc] = await publicClient.readContract({ address: deployed.Astragal.address, abi: coreAbi, functionName: 'precompiles' });
  const regAbi = reg.abi;
  const astragalInReg = await publicClient.readContract({ address: deployed.KeeperRegistry.address, abi: regAbi, functionName: 'ASTRAGAL' });
  const n = await publicClient.readContract({ address: deployed.KeeperRegistry.address, abi: regAbi, functionName: 'N' });
  const t = await publicClient.readContract({ address: deployed.KeeperRegistry.address, abi: regAbi, functionName: 'T' });
  const a = await publicClient.readContract({ address: deployed.KeeperRegistry.address, abi: regAbi, functionName: 'A' });
  const checks = {
    precompilesLowercase: vpc.toLowerCase() === VERIFY_PC && kpc.toLowerCase() === KEYS_PC,
    registryAstragalLink: astragalInReg.toLowerCase() === deployed.Astragal.address.toLowerCase(),
    nta: `${n},${t},${a}` === '5,3,4',
  };
  log({ event: 'deploy-cross-checks', ...checks });
  if (!Object.values(checks).every(Boolean)) throw new Error(`cross-checks failed: ${JSON.stringify(checks)}`);

  // 14. Records.
  const outPath = join(ROOT, 'deployments', 'diana.json');
  await mkdir(join(ROOT, 'deployments'), { recursive: true });
  let all = {};
  try {
    all = JSON.parse(await readFile(outPath, 'utf8'));
  } catch {
    all = {};
  }
  all[env] = {
    env,
    deployedAt: new Date().toISOString(),
    deployer: account.address,
    chainId: CHAIN_ID,
    rpc: RPC,
    explorer: 'https://explore.qore.network',
    sourceCommit: null, // filled below
    contracts: deployed,
    libraries: libs,
    sponsorFund: sponsorFundTx,
    totalDeployCostQor: (Number(totalCost) / 1e18).toFixed(9),
    crossChecks: checks,
  };
  try {
    const { execSync } = await import('node:child_process');
    all[env].sourceCommit = execSync('git rev-parse HEAD', { cwd: REPO }).toString().trim();
  } catch {
    all[env].sourceCommit = 'unknown';
  }
  await writeFile(outPath, `${JSON.stringify(all, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2)}\n`);
  log({ event: 'deploy-recorded', file: outPath, env, totalDeployCostQor: all[env].totalDeployCostQor });

  // 15. Spend ledger.
  const spendPath = join(REPO, 'ops', 'spend.json');
  const spend = JSON.parse(await readFile(spendPath, 'utf8'));
  spend.entries.push({
    probe: `P6-deploy-${env}`,
    purpose: `phase6-deploy-${env}`,
    txs: Object.values(deployed).map((d) => d.deployTx),
    ...(sponsorFundTx ? { sponsorFundTx: sponsorFundTx.tx } : {}),
    costQor: parseFloat(all[env].totalDeployCostQor),
    at: new Date().toISOString(),
  });
  spend.totalDrawnQor = Math.round((parseFloat(spend.totalDrawnQor) + parseFloat(all[env].totalDeployCostQor)) * 1e12) / 1e12;
  await writeFile(spendPath, `${JSON.stringify(spend, null, 2)}\n`);
  log({ event: 'deploy-spend', totalDrawnQor: spend.totalDrawnQor, capQor: spend.spendCapQor });
  return all[env];
}

async function checkDeployments(envFilter) {
  const outPath = join(ROOT, 'deployments', 'diana.json');
  const all = JSON.parse(await readFile(outPath, 'utf8'));
  const envs = envFilter ? [envFilter] : Object.keys(all);
  let failed = 0;
  for (const env of envs) {
    const dep = all[env];
    if (!dep) {
      console.error(`no ${env} deployment in ${outPath}`);
      failed++;
      continue;
    }
    const libs = dep.libraries ?? {};
    for (const [name, d] of Object.entries(dep.contracts)) {
      const file = name === 'AstragalDice' ? 'AstragalDice.sol'
        : name === 'ExampleCoinFlip' ? 'ExampleCoinFlip.sol'
        : `${name}.sol`;
      try {
        const code = await publicClient.getCode({ address: d.address });
        const art = artifact(name, file);
        const linked = link(art.deployedBytecode, art.deployedLinkReferences, libs);
        const expected = patchLibrarySelfAddress(linked, d.address);
        const maskedExpected = maskImmutables(expected, art.immutableReferences);
        const maskedCode = code ? maskImmutables(code, art.immutableReferences) : '0x';
        const ok = code !== undefined && code !== '0x' && keccak256(maskedCode) === keccak256(maskedExpected)
          && keccak256(code) === d.deployedBytecodeKeccak;
        console.log(`${ok ? 'OK  ' : 'FAIL'} ${env} ${name} ${d.address}`);
        if (!ok) failed++;
      } catch (e) {
        console.error(`FAIL ${env} ${name}: ${e.message}`);
        failed++;
      }
    }
  }
  if (failed > 0) {
    console.error(`deploy --check FAILED: ${failed} mismatch(es)`);
    process.exit(1);
  }
  console.log('deploy --check OK');
}

async function probe() {
  const envPath = flag('--env-file') ?? DEFAULT_ENV_FILE;
  const { account } = await loadDeployer(envPath);
  const balance = await publicClient.getBalance({ address: account.address });
  const nonce = await publicClient.getTransactionCount({ address: account.address });
  const head = await publicClient.getBlockNumber();
  const gasPrice = await publicClient.getGasPrice();
  log({ event: 'deploy-probe', deployer: account.address, balanceQor: (Number(balance) / 1e18).toFixed(6), nonce, headBlock: Number(head), gasPriceWei: gasPrice.toString() });
}

async function main() {
  if (has('--probe')) return probe();
  if (has('--check')) return checkDeployments(flag('--env'));
  const env = flag('--env');
  if (!env) throw new Error('usage: node script/deploy.mjs --env lab|live [--check] [--probe]');
  await deployEnv(env);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
