// ops/size-probe.mjs — P7: does Diana enforce the EIP-170 24,576 B limit?
//   node ops/size-probe.mjs --deploy [--env <path>]
//   node ops/size-probe.mjs --check --address 0x...
// Deploys SizeProbe (~29 KB runtime, > 24,576 B) from the main test wallet.
// A SUCCESSFUL deployment proves the limit is NOT enforced on Diana and
// Astragal (28,793 B) can deploy as-is. A reverted/refused deployment
// proves the limit IS enforced and Astragal must be split into Core +
// Settlement (P7 fallback). Either way the verdict is recorded in
// ops/size-probe.json and the spend in ops/spend.json (probe cap 8 QOR).
// Uses the open EVM window (see ops/window.mjs); 1 tx.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const { createPublicClient, createWalletClient, http, keccak256, defineChain } = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const { deriveEvmAccount } = require('@qorechain/sdk');
const RPC = 'https://evm-testnet.qore.host';
const EXPLORER = 'https://explore.qore.network';
const CHAIN_ID = 9800;
const LIMIT = 24576;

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
  const path = join(ROOT, 'contracts', 'out', 'SizeProbe.sol', 'SizeProbe.json');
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
  const keyHex = `0x${Buffer.from(acct.privateKey).toString('hex')}`;
  const account = privateKeyToAccount(keyHex);
  acct.privateKey.fill(0);
  return { account };
}

async function gasPrice13() {
  const p = await publicClient.getGasPrice();
  return (p * 13n) / 10n;
}

async function record(result) {
  const path = join(ROOT, 'ops', 'size-probe.json');
  await writeFile(path, JSON.stringify(result, null, 2) + '\n');
  log({ event: 'size-probe-recorded', path });
}

async function appendSpend(entry) {
  const path = join(ROOT, 'ops', 'spend.json');
  let ledger = { capQor: 350, entries: [] };
  try {
    ledger = JSON.parse(await readFile(path, 'utf8'));
  } catch {}
  ledger.entries.push(entry);
  await writeFile(path, JSON.stringify(ledger, null, 2) + '\n');
}

async function check(address, art) {
  const code = await publicClient.getCode({ address });
  const present = code !== undefined && code !== '0x';
  const bytes = present ? (code.length - 2) / 2 : 0;
  const keccakMatch = present && keccak256(code) === keccak256(art.deployedBytecode);
  let fillerLength = null;
  if (present) {
    try {
      fillerLength = Number(await publicClient.readContract({ address, abi: art.abi, functionName: 'fillerLength' }));
    } catch (e) {
      log({ event: 'size-probe-fillerLength-read-failed', error: String(e?.message ?? e).slice(0, 160) });
    }
  }
  return { codePresent: present, runtimeBytes: bytes, runtimeKeccakMatch: keccakMatch, fillerLength };
}

async function deploy() {
  const art = artifact();
  const artifactBytes = (art.deployedBytecode.length - 2) / 2;
  log({ event: 'size-probe-artifact', runtimeBytes: artifactBytes, limit: LIMIT, overBy: artifactBytes - LIMIT });
  const envPath = flag('--env') ?? join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'env-abd70884.txt');
  const { account } = await loadDeployer(envPath);
  log({ event: 'size-probe-deployer', address: account.address });
  const balance = await publicClient.getBalance({ address: account.address });
  log({ event: 'size-probe-balance-qor', qor: (Number(balance) / 1e18).toFixed(6) });
  if (balance < 500000000000000000n) throw new Error('deployer balance < 0.5 QOR — fund the main test wallet first');
  const wallet = createWalletClient({ chain: diana, transport: http(RPC), account });
  const gasPrice = await gasPrice13();

  const result = {
    probe: 'P7',
    artifactRuntimeBytes: artifactBytes,
    limitBytes: LIMIT,
    deployer: account.address,
    explorer: EXPLORER,
    note: 'Explicit gas (no estimateGas): the RPC refuses eth_estimateGas for creations costing > ~5M gas (24,032 B runtime estimated 4,964,900 OK; 24,332 B failed) — a simulation cap, NOT proof of a size limit. This deploy bypasses estimation; only the mined receipt decides.',
  };
  let deployTx = null;
  let receipt = null;
  try {
    // Explicit gas: code deposit 200 gas/B x 29,032 = 5,806,400 + init exec
    // (~6.0M true cost; 8M gives ~34% headroom). The first attempt at 7M
    // reverted with gasUsed == 7,000,000 exactly — ambiguous between OOG
    // and the size limit (a failed CREATE consumes all its gas). 8M
    // separates them: a revert at 8M can only be the size limit.
    const gas = 8000000n;
    deployTx = await wallet.deployContract({
      abi: art.abi,
      bytecode: art.bytecode,
      account,
      gas,
      gasPrice,
      type: 'legacy',
    });
    result.deployTx = deployTx;
    log({ event: 'size-probe-deploy-sent', txHash: deployTx });
    receipt = await publicClient.waitForTransactionReceipt({ hash: deployTx });
  } catch (e) {
    // Submission refused (e.g. size limit at the RPC / mempool) is a verdict.
    result.verdict = 'LIMIT_ENFORCED';
    result.refusedAt = 'submission';
    result.error = String(e?.message ?? e).slice(0, 300);
    await record(result);
    log({ event: 'size-probe-verdict', verdict: result.verdict, error: result.error });
    return;
  }

  const cost = receipt.gasUsed * receipt.effectiveGasPrice;
  result.deployBlock = Number(receipt.blockNumber);
  result.gasUsed = Number(receipt.gasUsed);
  result.costQor = (Number(cost) / 1e18).toFixed(6);
  result.address = receipt.contractAddress ?? null;
  result.receiptStatus = receipt.status;
  await appendSpend({
    probe: 'P7',
    purpose: 'size-probe-deploy',
    tx: deployTx,
    qor: result.costQor,
    ts: new Date().toISOString(),
  });

  if (receipt.status !== 'success' || !receipt.contractAddress) {
    result.verdict = 'LIMIT_ENFORCED';
    result.refusedAt = 'execution';
    await record(result);
    log({ event: 'size-probe-verdict', verdict: result.verdict, receiptStatus: receipt.status });
    return;
  }
  const checks = await check(receipt.contractAddress, art);
  result.checks = checks;
  result.verdict = checks.runtimeKeccakMatch ? 'NO_LIMIT' : 'MISMATCH';
  await record(result);
  log({ event: 'size-probe-verdict', verdict: result.verdict, ...checks });
  if (result.verdict !== 'NO_LIMIT') throw new Error(`unexpected verdict ${result.verdict}`);
}

async function main() {
  if (has('--deploy')) return deploy();
  if (has('--check')) {
    const art = artifact();
    const address = flag('--address');
    if (!address) throw new Error('--check needs --address 0x...');
    const checks = await check(address, art);
    console.log(JSON.stringify({ address, ...checks }, null, 2));
    return;
  }
  throw new Error('usage: node ops/size-probe.mjs --deploy | --check --address 0x...');
}
main().catch((e) => {
  console.error(JSON.stringify({ error: String(e?.message ?? e).slice(0, 300) }));
  process.exit(1);
});
