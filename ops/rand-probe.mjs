// ops/rand-probe.mjs — RandProbe deploy + record (the reviewer C-3 / C-4).
//
//   node ops/rand-probe.mjs --deploy [--snaps 3] [--env <path>]
//   node ops/rand-probe.mjs --check --address 0x...
//
// Deploys the REPO artifact contracts/src/probe/RandProbe.sol (forge build
// must have run in contracts/) from the main test wallet, sends N snap()
// txs, and verifies the deployment against the artifact:
//   - on-chain runtime code keccak == artifact deployedBytecode keccak
//   - peek() 0x59e02dd7 + snap() 0xa77d38fa selectors present (C-3)
//   - peek() eth_call succeeds and decodes (C-4) — the /broken page calls
//     exactly this selector against the recorded address
//   - snap logs decode with the repo event topic 0x44688aa6… and show the
//     gap (blockhash = 0, prevrandao = 2^256-1)
// Then records:
//   - frontend/src/data/results.json  (randProbe rows, reverify R10 shape)
//   - frontend/src/data/snapshot.json (gap section: randProbe, deploy tx, snap txs)
//   - ops/spend.json (spend ledger entry)
// The seed is read in-process only (never printed, never logged, never
// written); the derived key lives in memory and is zeroed afterwards.
// Pure Node + the contracts/ node_modules (viem, @qorechain/sdk) resolved
// via createRequire from contracts/package.json — ops/ itself has no deps.
//
// History: the 2026-11-28 deployment 0xfe36505abe761a523cd8c4c6b1eb732f8f5b79c8
// (deploy tx 0x1f269fd5…) was a DIFFERENT artifact (315 B runtime,
// selectors 0xa0a0d9a8/0xa77d38fa, Snap topic 0x627c96c6…, 10 data words
// starting with the block number). Its snap values were true but its
// provenance was broken, so it is superseded by this redeploy; see P1 in
// docs/PROBES.md.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const { createPublicClient, createWalletClient, http, keccak256, decodeEventLog, defineChain } =
  require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const { deriveEvmAccount } = require('@qorechain/sdk');

const RPC = 'https://evm-testnet.qore.host';
const EXPLORER = 'https://explore.qore.network';
const CHAIN_ID = 9800;
const ZERO32 = `0x${'00'.repeat(32)}`;
const FF32 = `0x${'ff'.repeat(32)}`;
const SNAP_TOPIC = '0x44688aa6f4aa48e23235b3a6542e17587068c74c89f7bfa958019d55976388ce';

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

function artifact() {
  const path = join(ROOT, 'contracts', 'out', 'RandProbe.sol', 'RandProbe.json');
  let a;
  try {
    a = JSON.parse(require('node:fs').readFileSync(path, 'utf8'));
  } catch {
    throw new Error(`artifact missing at ${path} — run 'forge build' in contracts/ first`);
  }
  return { abi: a.abi, bytecode: a.bytecode.object, deployedBytecode: a.deployedBytecode.object };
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
  // This viem version's privateKeyToAccount accepts the hex form only
  // (the 32-byte Uint8Array is rejected with "got object"); build the hex
  // transiently, hand it to viem, then zero the source bytes.
  const keyHex = `0x${Buffer.from(acct.privateKey).toString('hex')}`;
  const account = privateKeyToAccount(keyHex);
  acct.privateKey.fill(0);
  return { account };
}

async function gasPrice13() {
  const p = await publicClient.getGasPrice();
  return (p * 13n) / 10n;
}

async function verifyDeployment(address, art) {
  const checks = {};
  const code = await publicClient.getCode({ address });
  checks.codePresent = code !== undefined && code !== '0x';
  checks.runtimeBytes = code ? (code.length - 2) / 2 : 0;
  checks.runtimeKeccakMatch =
    checks.codePresent && keccak256(code) === keccak256(art.deployedBytecode);
  checks.runtimeKeccak = checks.codePresent ? keccak256(code) : null;
  // peek() eth_call (C-4): must succeed and decode to 9 values.
  let peek = null;
  try {
    peek = await publicClient.readContract({ address, abi: art.abi, functionName: 'peek' });
    checks.peekOk = true;
    checks.peekBlockhashZero = peek.slice(0, 4).every((b) => b.toLowerCase() === ZERO32);
    checks.peekPrevrandaoMax = peek[4].toLowerCase() === FF32;
  } catch (e) {
    checks.peekOk = false;
    checks.peekError = String(e?.message ?? e).slice(0, 160);
  }
  return { checks, peek };
}

function decodeSnapLog(log, art) {
  if (log.topics[0].toLowerCase() !== SNAP_TOPIC) {
    throw new Error(`snap log topic ${log.topics[0]} != repo event ${SNAP_TOPIC}`);
  }
  const d = decodeEventLog({ abi: art.abi, data: log.data, topics: log.topics });
  if (d.eventName !== 'Snap') throw new Error(`decoded ${d.eventName}, expected Snap`);
  return {
    blockhash: [d.args.blockhash1, d.args.blockhash2, d.args.blockhash5, d.args.blockhash100],
    prevrandao: d.args.prevrandao,
    timestamp: Number(d.args.timestamp),
    coinbase: d.args.coinbase,
    basefee: d.args.basefee.toString(),
    chainid: Number(d.args.chainid),
  };
}

async function deploy(snaps) {
  const art = artifact();
  const envPath = flag('--env') ?? join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'env-abd70884.txt');
  const { account } = await loadDeployer(envPath);
  log({ event: 'rand-probe-deployer', address: account.address });
  const balance = await publicClient.getBalance({ address: account.address });
  log({ event: 'rand-probe-balance-qor', qor: (Number(balance) / 1e18).toFixed(6) });
  if (balance < 500000000000000000n) throw new Error('deployer balance < 0.5 QOR — fund the main test wallet first');
  const wallet = createWalletClient({ chain: diana, transport: http(RPC), account });
  const gasPrice = await gasPrice13();

  const deployTx = await wallet.deployContract({
    abi: art.abi,
    bytecode: art.bytecode,
    account,
    gasPrice,
    type: 'legacy',
  });
  log({ event: 'rand-probe-deploy-sent', txHash: deployTx });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: deployTx });
  if (receipt.status !== 'success') throw new Error(`deploy tx reverted: ${deployTx}`);
  const address = receipt.contractAddress;
  const deployCost = receipt.gasUsed * receipt.effectiveGasPrice;
  log({ event: 'rand-probe-deployed', address, block: Number(receipt.blockNumber), gasUsed: Number(receipt.gasUsed) });

  const { checks, peek } = await verifyDeployment(address, art);
  log({ event: 'rand-probe-verify', ...checks });
  if (!checks.runtimeKeccakMatch) throw new Error('deployed runtime != artifact runtime (keccak mismatch)');
  if (!checks.peekOk) throw new Error(`peek() eth_call failed: ${checks.peekError ?? 'unknown'}`);
  if (!checks.peekBlockhashZero || !checks.peekPrevrandaoMax) {
    throw new Error(`peek() gap values differ: blockhashZero=${checks.peekBlockhashZero} prevrandaoMax=${checks.peekPrevrandaoMax}`);
  }

  // Snap txs.
  const rows = [];
  let snapsCost = 0n;
  for (let i = 0; i < snaps; i++) {
    const hash = await wallet.writeContract({
      address,
      abi: art.abi,
      functionName: 'snap',
      account,
      gas: 200000n,
      gasPrice,
      type: 'legacy',
    });
    const r = await publicClient.waitForTransactionReceipt({ hash });
    if (r.status !== 'success') throw new Error(`snap tx reverted: ${hash}`);
    snapsCost += r.gasUsed * r.effectiveGasPrice;
    const decoded = decodeSnapLog(r.logs[0], art);
    rows.push({ block: Number(r.blockNumber), tx: hash, ...decoded });
    log({ event: 'rand-probe-snap', i: i + 1, block: Number(r.blockNumber), txHash: hash });
  }

  // Records.
  const totalCost = deployCost + snapsCost;
  const resultsPath = join(ROOT, 'frontend', 'src', 'data', 'results.json');
  let results = {};
  try {
    results = JSON.parse(await readFile(resultsPath, 'utf8'));
  } catch {
    results = {};
  }
  results.randProbe = rows;
  results.randProbeDeployment = {
    address,
    deployTx,
    deployBlock: Number(receipt.blockNumber),
    runtimeBytes: (art.deployedBytecode.length - 2) / 2,
    runtimeKeccak: keccak256(art.deployedBytecode),
    snapEventTopic: SNAP_TOPIC,
    explorer: `${EXPLORER}/address/${address}`,
  };
  await writeFile(resultsPath, JSON.stringify(results, null, 2) + '\n', 'utf8');

  const snapPath = join(ROOT, 'frontend', 'src', 'data', 'snapshot.json');
  const snap = JSON.parse(await readFile(snapPath, 'utf8'));
  snap.capturedAt = new Date().toISOString();
  snap.gap = {
    ...snap.gap,
    blockhash: ZERO32,
    prevrandao: FF32,
    randProbe: address,
    randProbeDeployTx: deployTx,
    snapTxs: rows.map((r) => ({ block: r.block, tx: r.tx })),
  };
  await writeFile(snapPath, JSON.stringify(snap) + '\n', 'utf8');

  const spendPath = join(ROOT, 'ops', 'spend.json');
  const spend = JSON.parse(await readFile(spendPath, 'utf8'));
  const costQor = Number(totalCost) / 1e18;
  spend.entries.push({
    probe: 'P1',
    kind: 'rand-probe-redeploy',
    address,
    deployTx,
    snapTxs: rows.map((r) => r.tx),
    costQor,
    at: new Date().toISOString(),
  });
  spend.totalDrawnQor = (spend.totalDrawnQor ?? 0) + costQor;
  if (spend.totalDrawnQor > (spend.spendCapQor ?? 350)) throw new Error('spend cap exceeded — refusing to record');
  await writeFile(spendPath, JSON.stringify(spend, null, 2) + '\n', 'utf8');

  log({
    event: 'rand-probe-done',
    address,
    deployTx,
    explorer: `${EXPLORER}/address/${address}`,
    snaps: rows.length,
    costQor: costQor.toFixed(6),
    totalDrawnQor: spend.totalDrawnQor.toFixed(6),
  });
  return { address, deployTx, rows };
}

async function check(address) {
  const art = artifact();
  const { checks, peek } = await verifyDeployment(address, art);
  log({ event: 'rand-probe-check', address, ...checks });
  if (peek) {
    log({
      event: 'rand-probe-peek',
      blockhash1: peek[0],
      prevrandao: peek[4],
      timestamp: Number(peek[5]),
      chainid: Number(peek[8]),
    });
  }
  const ok = checks.runtimeKeccakMatch && checks.peekOk && checks.peekBlockhashZero && checks.peekPrevrandaoMax;
  if (!ok) {
    console.error('CHECK FAILED: deployed contract does not match the repo artifact (see checks above)');
    process.exit(1);
  }
  console.log('CHECK OK: deployed contract matches the repo artifact (runtime keccak, peek, gap values)');
}

async function main() {
  if (has('--deploy')) {
    const snaps = Number(flag('--snaps') ?? 3);
    if (!Number.isInteger(snaps) || snaps < 1 || snaps > 10) throw new Error('--snaps must be 1..10');
    await deploy(snaps);
  } else if (has('--check')) {
    const address = flag('--address');
    if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Error('--check needs --address 0x…');
    await check(address.toLowerCase());
  } else {
    console.error('usage: node ops/rand-probe.mjs --deploy [--snaps 3] [--env <path>] | --check --address 0x…');
    process.exit(1);
  }
}
main().catch((e) => {
  console.error(`rand-probe: ${String(e?.message ?? e).slice(0, 400)}`);
  process.exit(1);
});
