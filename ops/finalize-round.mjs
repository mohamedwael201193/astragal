// Finalize one round and record the outcome.
//   node ops/finalize-round.mjs --round 1
// Used for round 1 (opened 2026-11-29 ~04:15 UTC, zero commits: the guest
// was underfunded at commit time and the commit window closed 5 blocks
// before the top-up landed). finalize() on a zero-participant round sets
// status Failed (3) and emits RoundFailed — the clean close for an empty
// round. Waits until the round is finalizable (revealEnd, or reconEnd).
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const {
  createPublicClient, createWalletClient, http,
  defineChain,
} = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const { deriveEvmAccount } = require('@qorechain/sdk');

const RPC = 'https://evm-testnet.qore.host';
const CHAIN_ID = 9800;
const CORE = '0x30bc333b19ad70d485ed7526443b0fb530980e37';
const VIEWS = '0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb';
const DEPLOYER_ENV = '/home/hatch/workspace/user/files/env-abd70884.txt';

const diana = defineChain({
  id: CHAIN_ID, name: 'QoreChain Diana Testnet',
  nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const publicClient = createPublicClient({ chain: diana, transport: http(RPC) });
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const log = (o) => console.log(JSON.stringify({ ts: new Date().toISOString(), ...o }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const round = BigInt(flag('--round') ?? '1');
  const viewsAbi = JSON.parse(await readFile(join(ROOT, 'contracts', 'abi', 'AstragalViews.json'), 'utf8')).abi;
  const coreAbi = JSON.parse(await readFile(join(ROOT, 'contracts', 'abi', 'Astragal.json'), 'utf8')).abi;

  const raw = await readFile(DEPLOYER_ENV, 'utf8');
  const line = raw.split('\n').map((l) => l.replace(/\r$/, '')).find((l) => l.startsWith('seed='));
  const acct = await deriveEvmAccount(line.slice('seed='.length).trim());
  const deployer = privateKeyToAccount(`0x${Buffer.from(acct.privateKey).toString('hex')}`);
  acct.privateKey.fill(0);
  const wallet = createWalletClient({ chain: diana, transport: http(RPC), account: deployer });
  const gasPrice = (await publicClient.getGasPrice()) * 13n / 10n;

  const timing = await publicClient.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'timing', args: [round] });
  const [openBlock, commitEnd, ackEnd, revealEnd, reconEnd] = timing.map(Number);
  const [anchorsIncluded, guestsIncluded] = await publicClient.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'strength', args: [round] });
  log({ event: 'finalize-round-state', round: Number(round), openBlock, commitEnd, ackEnd, revealEnd, reconEnd, anchorsIncluded, guestsIncluded });

  // Early finalize needs block >= revealEnd AND unresolved == 0; late needs
  // block >= reconEnd. Wait for revealEnd (enough when nothing is unresolved).
  for (;;) {
    const head = Number(await publicClient.getBlockNumber());
    if (head >= revealEnd) break;
    if (head % 20 === 0) log({ event: 'finalize-round-waiting', head, revealEnd });
    await sleep(5000);
  }
  const finTx = await wallet.writeContract({ address: CORE, abi: coreAbi, functionName: 'finalize', args: [round], account: deployer, gasPrice, type: 'legacy' });
  const finRc = await publicClient.waitForTransactionReceipt({ hash: finTx });
  if (finRc.status !== 'success') throw new Error(`finalize reverted: ${finTx}`);
  const status = await publicClient.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'status', args: [round] });
  const [value, ready] = await publicClient.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'randomness', args: [round] });
  log({ event: 'finalize-round-done', round: Number(round), finTx, block: Number(finRc.blockNumber), status, ready, value });
  if (Number(status) !== 3) throw new Error(`expected status Failed (3), got ${status}`);

  const evidence = {
    round: Number(round),
    network: 'diana-testnet',
    chainId: CHAIN_ID,
    core: CORE,
    views: VIEWS,
    openBlock, commitEnd, ackEnd, revealEnd, reconEnd,
    txs: { open: '0xbf7dce80503ba3b2b82423b48aa31e0214ccddfaeec5b289501c080e07107524', finalize: finTx },
    blocks: { open: 10948874, finalize: Number(finRc.blockNumber) },
    status: Number(status),
    statusName: 'Failed',
    value, ready,
    anchorsIncluded, guestsIncluded,
    cause: 'Zero commits: the house guest held 0.05 QOR at commit time (registration + three window opens had burned its 0.5 QOR float) while commitGuest costs ~0.22 QOR; the top-up to 1.5 QOR landed at block 10948979, 5 blocks after commitEnd 10948974. finalize() on a zero-participant round sets Failed — the contract behaved as specified.',
    fix: 'first-round.mjs now funds the guest to 1.5 QOR (threshold 1.0 QOR) and reuses a live EVM window from ops/guest-window.json instead of re-opening it (~0.15 QOR per open). Round 2 runs the full flow on the same guest (balance 1.5 QOR, window live until ~10966151).',
  };
  await mkdir(join(ROOT, 'evidence', 'rounds'), { recursive: true });
  await writeFile(join(ROOT, 'evidence', 'rounds', `${CORE.slice(2, 10).toLowerCase()}-live-${Number(round)}.json`), `${JSON.stringify(evidence, null, 2)}\n`);
  log({ event: 'finalize-round-evidence', file: `evidence/rounds/${CORE.slice(2, 10).toLowerCase()}-live-${Number(round)}.json` });

  const gasCost = finRc.gasUsed * finRc.effectiveGasPrice;
  const spendPath = join(ROOT, 'ops', 'spend.json');
  const spend = JSON.parse(await readFile(spendPath, 'utf8'));
  spend.entries.push({
    probe: 'P6-first-round',
    purpose: 'finalize-empty-round-1-failed',
    round: Number(round),
    txs: [finTx],
    costQor: parseFloat((Number(gasCost) / 1e18).toFixed(9)),
  });
  spend.totalDrawnQor = parseFloat(spend.entries.reduce((a, e) => a + (e.costQor ?? (e.qor ? parseFloat(e.qor) : 0)), 0).toFixed(9)); // some legacy entries carry cost under `qor`
  await writeFile(spendPath, `${JSON.stringify(spend, null, 2)}\n`);
  log({ event: 'finalize-round-spend', totalDrawnQor: spend.totalDrawnQor, capQor: spend.capQor ?? 350 });
}

main().catch((e) => { console.error(e); process.exit(1); });
