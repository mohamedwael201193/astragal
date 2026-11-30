// contracts/live/run.mjs — LIVE SUITE for Q14 + Q15 (docs/PQ_CHECKLIST.md,
// docs/THREAT_MODEL.md §7 items 2-3).
//
//   node contracts/live/run.mjs --env lab|live|both [--only q14|q15]
//   node contracts/live/run.mjs --env lab --setup-only
//
// What it does, per env (LAB first, then LIVE):
//   SETUP (once): fresh throwaway runner + guest keys (already generated,
//     mode-600, OUTSIDE the repo at ~/workspace/user/files/astragal-live-suite/);
//     runner funded from the dashboard faucet with test QOR, which carries no
//     value; the run is a testnet run, and the spend it records is gas only.
//     runner PQC-registers + opens its EVM window;
//     guest PQC-registers; LAB only: the four existing house keepers claim
//     LAB seats 1-4 (bond paid by the runner, refundTo = runner, so the bond
//     returns to the runner on leave/withdraw — the LAB bond is a lock, not
//     a sink). The runner submits EVERY EVM tx; the guest/keepers only sign
//     ML-DSA-87 digests off chain. The guest never sends an EVM tx itself.
//   Q14: open a round -> the LiveSuiteConsumer requests via the router
//     (bound to THIS round, checked) -> guest commit -> guest reveal ->
//     finalize (Finalized) -> router fulfil -> verify the fulfil result
//     equals VIEWS.derive(round, consumer, tag), the consumer recorded the
//     callback, and derive() separates consumers/tags (read-only checks).
//   Q15: open a fresh round -> submit a VALIDLY-SIGNED commitGuest whose
//     deadline is already past -> the tx is MINED as a revert; the revert
//     reason is proven to be Expired() (eth_call at the mined block) ->
//     repeat with a garbage signature (proves Expired precedes _requireSig)
//     -> finalize the empty round to Failed, closing it cleanly.
//
// Secrets: read in-process only, never printed or logged. Only addresses,
// tx hashes, balances and receipts are logged. Funding is faucet QOR
// (testnet, no value) — NEVER the user's seed or private keys.
// Exit codes: 0 ok; 2 funding gate (runner balance < 5 QOR — claim the
// faucet to the runner qor1 address and re-run); 1 any other failure.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const requireKeeper = createRequire(join(ROOT, 'keeper', 'package.json'));
const {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  encodeAbiParameters,
  decodeAbiParameters,
  encodeFunctionData,
  defineChain,
  stringToHex,
} = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const {
  deriveEvmAccount,
  deriveUnifiedAccount,
  hexToBech32,
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  signProofOfPossession,
  recommendedGasPriceUqor,
  calculateFee,
  openEvmWindowMsg,
  fetchKemKey,
} = require('@qorechain/sdk');
const { ml_dsa87 } = require('@noble/post-quantum/ml-dsa.js');
const { sealKeysFromSeed } = requireKeeper('@qorechain/qoreseal');

const RPC = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const REST = process.env.REST_URL ?? 'https://api-testnet.qore.host';
const CHAIN_ID = 9800;
const KEYS_PC = '0x0000000000000000000000000000000000000a02';
const SECRETS_DIR = join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'astragal-live-suite');
const STATE_PATH = join(ROOT, 'contracts', 'live', 'state.json');
const EVIDENCE_PATH = join(ROOT, 'evidence', 'live-suite', 'Q14_Q15.json');
const SPEND_PATH = join(ROOT, 'ops', 'spend.json');

const diana = defineChain({
  id: CHAIN_ID, name: 'QoreChain Diana', network: 'qorechain-diana',
  nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const publicClient = createPublicClient({ chain: diana, transport: http(RPC) });
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const has = (n) => args.includes(n);
const log = (o) => console.log(JSON.stringify({ ts: new Date().toISOString(), ...o }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const P = 2n ** 256n - 189n; // Shamir field prime (Spec 2.3)
const qor = (wei) => (Number(wei) / 1e18).toFixed(9);

async function loadJson(path) { return JSON.parse(await readFile(path, 'utf8')); }
async function saveJson(path, obj) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(obj, null, 2)}\n`);
}

const DEPLOY = await loadJson(join(ROOT, 'contracts', 'deployments', 'diana.json'));
const ENVS = {
  lab: {
    label: 'LAB',
    ...DEPLOY.lab.contracts,
    bondQor: parseFloat(DEPLOY.lab.contracts.KeeperRegistry.constructorArgs.keeperBondQor),
    minLead: DEPLOY.lab.contracts.AstragalRouter.constructorArgs.minLead,
  },
  live: {
    label: 'LIVE',
    ...DEPLOY.live.contracts,
    bondQor: parseFloat(DEPLOY.live.contracts.KeeperRegistry.constructorArgs.keeperBondQor),
    minLead: DEPLOY.live.contracts.AstragalRouter.constructorArgs.minLead,
  },
};
for (const e of Object.values(ENVS)) {
  e.core = e.Astragal.address; e.views = e.AstragalViews.address;
  e.router = e.AstragalRouter.address; e.registry = e.KeeperRegistry.address;
}

let coreAbi, viewsAbi, routerAbi, registryAbi, consumerAbi, consumerBytecode;
async function loadAbis() {
  coreAbi = (await loadJson(join(ROOT, 'contracts', 'abi', 'Astragal.json'))).abi;
  viewsAbi = (await loadJson(join(ROOT, 'contracts', 'abi', 'AstragalViews.json'))).abi;
  routerAbi = (await loadJson(join(ROOT, 'contracts', 'abi', 'AstragalRouter.json'))).abi;
  registryAbi = (await loadJson(join(ROOT, 'contracts', 'abi', 'KeeperRegistry.json'))).abi;
  const consumer = await loadJson(join(ROOT, 'contracts', 'out', 'LiveSuiteConsumer.sol', 'LiveSuiteConsumer.json'));
  consumerAbi = consumer.abi;
  consumerBytecode = consumer.bytecode.object;
}

// ---- shared state (no secrets) ----
let state = { runner: null, guest: null, window: null, consumers: {}, labSeats: {}, rounds: {} };
try { state = { ...state, ...(await loadJson(STATE_PATH)) }; } catch { /* first run */ }
async function saveState() { await saveJson(STATE_PATH, state); }

const spend = { entries: [], evmGasWei: 0n, cosmosFeesWei: 0n };
function noteEvm(rc) { if (rc?.gasUsed != null) spend.evmGasWei += rc.gasUsed * rc.effectiveGasPrice; }
function noteCosmosFeeWei(wei) { spend.cosmosFeesWei += BigInt(wei); }

async function fetchJson(url, init) {
  const res = await fetch(url, init);
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}: ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}
function restBroadcaster(rest) {
  return {
    async broadcastTx(txBytes) {
      const j = await fetchJson(`${rest}/cosmos/tx/v1beta1/txs`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tx_bytes: Buffer.from(txBytes).toString('base64'), mode: 'BROADCAST_MODE_SYNC' }),
      });
      const tr = j.tx_response ?? {};
      return { code: Number(tr.code ?? 0), transactionHash: tr.txhash ?? '', height: Number(tr.height ?? 0), gasUsed: BigInt(tr.gas_used ?? 0), gasWanted: BigInt(tr.gas_wanted ?? 0), rawLog: tr.raw_log ?? '' };
    },
  };
}
async function cosmosSend(signer, messages, memo, gasLimit) {
  const senderQor1 = signer.address;
  const auth = await fetchJson(`${REST}/cosmos/auth/v1beta1/accounts/${senderQor1}`).catch(() => ({ account: {} }));
  const acct = auth.account ?? {};
  const gasPrice = await recommendedGasPriceUqor({ rest: REST });
  const fee = calculateFee(gasLimit, `${gasPrice}uqor`);
  const feeUqor = BigInt(fee.amount[0].amount);
  const res = await signer.signAndBroadcast(restBroadcaster(REST), {
    chainId: 'qorechain-diana', messages, fee,
    accountNumber: BigInt(acct.account_number ?? '0'), sequence: BigInt(acct.sequence ?? '0'), memo,
  });
  if (res.code !== 0) throw new Error(`Cosmos tx failed code=${res.code}: ${String(res.rawLog ?? '').slice(0, 300)}`);
  // Cosmos fee is charged in uqor (1 QOR = 1e6 uqor); EVM-side 1 QOR = 1e18 wei.
  noteCosmosFeeWei(feeUqor * 10n ** 12n);
  return res.transactionHash;
}
async function keyStatus(address) {
  const data = encodeFunctionData({
    abi: [{ type: 'function', name: 'pqcKeyStatus', inputs: [{ type: 'address' }], outputs: [{ type: 'bool' }, { type: 'uint8' }, { type: 'bytes' }, { type: 'bool' }], stateMutability: 'view' }],
    functionName: 'pqcKeyStatus', args: [address],
  });
  const ret = await publicClient.call({ to: KEYS_PC, data });
  const [registered, algoId, pk, possessionProven] = decodeAbiParameters(
    [{ type: 'bool' }, { type: 'uint8' }, { type: 'bytes' }, { type: 'bool' }], ret.data);
  return { registered, algoId, pkLen: (pk.length - 2) / 2, pk, possessionProven };
}
async function registerPqc(unified, qor1, memo, gasLimit = 800_000) {
  const proof = signProofOfPossession({ chainId: 'qorechain-diana', account: qor1, keypair: unified.pqc });
  const msg = buildRegisterPqcKeyMsg(qor1, { pqcKeypair: unified.pqc, proofOfPossession: proof });
  const signer = new EthNativeSigner(unified, { rest: REST });
  const tx = await cosmosSend(signer, [msg], memo, gasLimit);
  for (let i = 0; i < 24; i++) {
    await sleep(5000);
    const ks = await keyStatus(unified.evm);
    if (ks.registered && ks.possessionProven) return tx;
  }
  throw new Error(`PQC registration not visible after 2 min: ${tx}`);
}
async function openWindow(unified, qor1, blocks, maxTxs, maxValueWei, memo) {
  const signer = new EthNativeSigner(unified, { rest: REST });
  const msg = openEvmWindowMsg({ sender: qor1, blocks, maxTxs, maxValue: maxValueWei.toString() });
  const tx = await cosmosSend(signer, [msg], memo, 1_000_000);
  let openedHeight = 0;
  for (let i = 0; i < 12; i++) {
    await sleep(5000);
    const txq = await fetchJson(`${REST}/cosmos/tx/v1beta1/txs/${tx}`).catch(() => null);
    if (txq?.tx_response?.height && Number(txq.tx_response.height) > 0) { openedHeight = Number(txq.tx_response.height); break; }
  }
  if (!openedHeight) throw new Error(`window tx inclusion height not found: ${tx}`);
  return { txHash: tx, openedHeight, blocks, maxTxs, txsUsed: 0 };
}
async function waitBlock(target, label) {
  for (;;) {
    const head = await publicClient.getBlockNumber();
    if (head >= target) { log({ event: 'wait-done', label, head: Number(head), target: Number(target) }); return head; }
    await sleep(1000);
  }
}
function pqSign(secretKey, digest) {
  const msgBytes = new TextEncoder().encode(`qorechain-msg-v1|qorechain-diana|0x${digest.slice(2).toLowerCase()}`);
  if (msgBytes.length !== 99) throw new Error(`pqMessage is ${msgBytes.length} bytes, expected 99`);
  const sig = ml_dsa87.sign(msgBytes, secretKey, { extraEntropy: false });
  if (sig.length !== 4627) throw new Error(`sig is ${sig.length} bytes, expected 4627`);
  return `0x${Buffer.from(sig).toString('hex')}`;
}
function randomScalar() {
  for (;;) { const v = BigInt(`0x${randomBytes(32).toString('hex')}`); if (v < P) return v; }
}
// Raw eth_call (fetch, not viem) so a revert's error.data comes back verbatim.
async function ethCallRevert(to, data, blockTag) {
  const body = { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, blockTag] };
  const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json();
  if (j.result !== undefined) return { ok: true, data: j.result };
  return { ok: false, data: j.error?.data ?? null, message: j.error?.message ?? '' };
}
const EXPIRED_SELECTOR = keccak256(stringToHex('Expired()')).slice(0, 10);

// ---- accounts (secrets read in-process only, never logged) ----
let runner, runnerWallet, guestUnified, guestEvmAcct, guestWallet, gasPrice;
async function loadAccounts() {
  const runnerSecrets = await loadJson(join(SECRETS_DIR, 'runner.json'));
  const guestSecrets = await loadJson(join(SECRETS_DIR, 'guest.json'));
  const runnerUnified = await deriveUnifiedAccount(runnerSecrets.mnemonic);
  const runnerEvm = await deriveEvmAccount(runnerSecrets.mnemonic);
  runner = privateKeyToAccount(`0x${Buffer.from(runnerEvm.privateKey).toString('hex')}`);
  runnerEvm.privateKey.fill(0);
  guestUnified = await deriveUnifiedAccount(guestSecrets.mnemonic);
  const guestEvm = await deriveEvmAccount(guestSecrets.mnemonic);
  guestEvmAcct = privateKeyToAccount(`0x${Buffer.from(guestEvm.privateKey).toString('hex')}`);
  guestEvm.privateKey.fill(0);
  runnerWallet = createWalletClient({ chain: diana, transport: http(RPC), account: runner });
  guestWallet = createWalletClient({ chain: diana, transport: http(RPC), account: guestEvmAcct });
  gasPrice = (await publicClient.getGasPrice()) * 13n / 10n;
  state.runner = { evm: runner.address, qor1: hexToBech32(runner.address, 'qor') };
  state.guest = { evm: guestEvmAcct.address, qor1: hexToBech32(guestEvmAcct.address, 'qor') };
  await saveState();
  log({ event: 'accounts', runner: runner.address, runnerQor1: state.runner.qor1, guest: guestEvmAcct.address, guestQor1: state.guest.qor1 });
}

// ---- setup ----
async function setup(envName) {
  const env = ENVS[envName];
  await loadAccounts();
  const runnerBal = await publicClient.getBalance({ address: runner.address });
  log({ event: 'setup-balance', env: env.label, runnerQor: qor(runnerBal) });
  if (runnerBal < 5n * 10n ** 18n) {
    console.error(`FUNDING GATE: runner ${state.runner.qor1} holds ${qor(runnerBal)} QOR, need >= 5 QOR.\nClaim the dashboard faucet (100 QOR, once per 24h) to that address:\n  1. Open https://dashboard.qorechain.io/faucet and sign in.\n  2. Paste ${state.runner.qor1} as the Wallet Address.\n  3. Select Request Tokens, wait for "Tokens Sent!".\nThen re-run this script.`);
    process.exit(2);
  }
  // Runner PQC registration (mirrors first-round; the runner never signs
  // ML-DSA digests as the authenticated party, but registration is the
  // proven first-tx shape on this chain).
  let ks = await keyStatus(runner.address);
  log({ event: 'setup-runner-keystatus', ...{ registered: ks.registered, possessionProven: ks.possessionProven } });
  if (!ks.registered || !ks.possessionProven) {
    const runnerUnified = await deriveUnifiedAccount((await loadJson(join(SECRETS_DIR, 'runner.json'))).mnemonic);
    const tx = await registerPqc(runnerUnified, state.runner.qor1, 'astragal live-suite runner pqc register');
    runnerUnified.pqc.secretKey.fill(0);
    log({ event: 'setup-runner-registered', tx });
  }
  // Guest: fund for its Cosmos registration fee, then PQC-register.
  let guestBal = await publicClient.getBalance({ address: guestEvmAcct.address });
  if (guestBal < 200000000000000000n) {
    const fundTx = await runnerWallet.sendTransaction({ account: runner, to: guestEvmAcct.address, value: 300000000000000000n, gasPrice, type: 'legacy' });
    const fr = await publicClient.waitForTransactionReceipt({ hash: fundTx });
    if (fr.status !== 'success') throw new Error(`guest fund tx reverted: ${fundTx}`);
    noteEvm(fr);
    log({ event: 'setup-guest-funded', tx: fundTx, block: Number(fr.blockNumber), amountQor: 0.3 });
  }
  ks = await keyStatus(guestEvmAcct.address);
  log({ event: 'setup-guest-keystatus', ...{ registered: ks.registered, possessionProven: ks.possessionProven } });
  if (!ks.registered || !ks.possessionProven) {
    const tx = await registerPqc(guestUnified, state.guest.qor1, 'astragal live-suite guest pqc register');
    log({ event: 'setup-guest-registered', tx });
    const ks1 = await keyStatus(guestEvmAcct.address);
    if (!ks1.registered || ks1.algoId !== 1 || ks1.pkLen !== 2592 || !ks1.possessionProven) throw new Error(`guest key status not PoP-true: ${JSON.stringify(ks1)}`);
  }
  // Runner EVM window (reuse if live: 17,280 blocks / 500 txs).
  const headNow = Number(await publicClient.getBlockNumber());
  const win = state.window;
  if (!win || !win.txHash || headNow >= win.openedHeight + (win.blocks ?? 17280)) {
    const runnerUnified = await deriveUnifiedAccount((await loadJson(join(SECRETS_DIR, 'runner.json'))).mnemonic);
    const w = await openWindow(runnerUnified, state.runner.qor1, 17280, 500, 100n * 10n ** 18n, 'astragal live-suite runner window');
    runnerUnified.pqc.secretKey.fill(0);
    state.window = w;
    await saveState();
    log({ event: 'setup-runner-window', ...w });
  } else {
    log({ event: 'setup-runner-window-reused', txHash: win.txHash, openedHeight: win.openedHeight, validUntil: win.openedHeight + (win.blocks ?? 17280), txsUsed: win.txsUsed ?? 0 });
  }
  // Consumer contract per env (deploy once, fund the fee escrow).
  if (!state.consumers[envName]) {
    const hash = await runnerWallet.deployContract({ abi: consumerAbi, bytecode: consumerBytecode, account: runner, gasPrice, type: 'legacy' });
    const rc = await publicClient.waitForTransactionReceipt({ hash });
    if (rc.status !== 'success' || !rc.contractAddress) throw new Error(`consumer deploy reverted: ${hash}`);
    noteEvm(rc);
    state.consumers[envName] = rc.contractAddress;
    await saveState();
    log({ event: 'setup-consumer-deployed', env: env.label, consumer: rc.contractAddress, tx: hash, block: Number(rc.blockNumber) });
  }
  const consumerBal = await publicClient.getBalance({ address: state.consumers[envName] });
  if (consumerBal < 10000000000000000n) {
    const fundTx = await runnerWallet.sendTransaction({ account: runner, to: state.consumers[envName], value: 10000000000000000n, gasPrice, type: 'legacy' });
    const fr = await publicClient.waitForTransactionReceipt({ hash: fundTx });
    if (fr.status !== 'success') throw new Error(`consumer fund tx reverted: ${fundTx}`);
    noteEvm(fr);
    log({ event: 'setup-consumer-funded', env: env.label, tx: fundTx, amountQor: 0.01 });
  }
  // LAB only: claim seats 1-4 with the existing house keepers.
  if (envName === 'lab') await claimLabSeats(env);
}

async function claimLabSeats(env) {
  const already = state.labSeats.claimed ?? [];
  for (let seat = 1; seat <= 4; seat++) {
    if (already.includes(seat)) { log({ event: 'lab-seat-already', seat }); continue; }
    const saved = await loadJson(join(process.env.HOME ?? '', 'workspace', 'user', 'files', `astragal-house-keeper-${seat}.json`));
    const unified = await deriveUnifiedAccount(saved.mnemonic);
    const keeperEvm = unified.evm;
    const keeperQor1 = hexToBech32(keeperEvm, 'qor');
    const info = await publicClient.readContract({ address: env.registry, abi: registryAbi, functionName: 'seatInfo', args: [seat] });
    if (info[0].toLowerCase() !== '0x0000000000000000000000000000000000000000') {
      if (info[0].toLowerCase() !== keeperEvm.toLowerCase()) throw new Error(`LAB seat ${seat} held by ${info[0]}, not ${keeperEvm}`);
      log({ event: 'lab-seat-held', seat, keeper: keeperEvm });
      already.push(seat);
      continue;
    }
    const ks = await keyStatus(keeperEvm);
    if (!ks.registered || !ks.possessionProven) throw new Error(`keeper ${seat} key not PoP-true`);
    const kemKeys = sealKeysFromSeed(Buffer.from(saved.kemSeedHex, 'hex'));
    const kemHash = keccak256(`0x${Buffer.from(kemKeys.mlkemPublicKey).toString('hex')}`);
    const onChainKem = await fetchKemKey({ rest: REST, address: keeperQor1 }).catch(() => null);
    const onChainHash = onChainKem?.found ? keccak256(`0x${Buffer.from(onChainKem.key.publicKey).toString('hex')}`) : null;
    if (onChainHash?.toLowerCase() !== kemHash.toLowerCase()) throw new Error(`keeper ${seat} on-chain KEM hash mismatch`);
    const deadline = BigInt(Number(await publicClient.getBlockNumber()) + 1000);
    const digest = await publicClient.readContract({ address: env.registry, abi: registryAbi, functionName: 'digestSeatClaim', args: [seat, keeperEvm, kemHash, runner.address, deadline] });
    const sig = pqSign(unified.pqc.secretKey, digest);
    unified.pqc.secretKey.fill(0);
    const bond = BigInt(Math.round(env.bondQor * 1e18));
    const claimTx = await runnerWallet.writeContract({
      address: env.registry, abi: registryAbi, functionName: 'claimSeat',
      args: [seat, keeperEvm, kemHash, runner.address, deadline, sig],
      account: runner, value: bond, gas: 2000000n, gasPrice, type: 'legacy',
    });
    const cr = await publicClient.waitForTransactionReceipt({ hash: claimTx });
    if (cr.status !== 'success') throw new Error(`LAB claimSeat seat ${seat} reverted: ${claimTx}`);
    noteEvm(cr);
    log({ event: 'lab-seat-claimed', seat, keeper: keeperEvm, tx: claimTx, block: Number(cr.blockNumber), bondQor: env.bondQor, refundTo: runner.address });
    already.push(seat);
  }
  state.labSeats = { claimed: already, refundTo: runner.address };
  await saveState();
  const head = await publicClient.getBlockNumber();
  const epoch = await publicClient.readContract({ address: env.registry, abi: registryAbi, functionName: 'epochOf', args: [head] });
  const occupied = await publicClient.readContract({ address: env.registry, abi: registryAbi, functionName: 'occupiedCount', args: [epoch] });
  log({ event: 'lab-committee', epoch: Number(epoch), occupied: Number(occupied) });
  if (Number(occupied) < 4) throw new Error(`LAB committee not ready: occupied=${occupied}`);
}

// ---- Q14 ----
async function runQ14(envName) {
  const env = ENVS[envName];
  const consumer = state.consumers[envName];
  if (!consumer) throw new Error(`no consumer deployed for ${envName}; run setup first`);
  const out = { env: env.label, consumer, core: env.core, views: env.views, router: env.router };
  // Open a round (retry past an epoch boundary if EpochEnding).
  let openTx, openRc, round, timing;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      openTx = await runnerWallet.writeContract({ address: env.core, abi: coreAbi, functionName: 'openRound', account: runner, gasPrice, type: 'legacy' });
      openRc = await publicClient.waitForTransactionReceipt({ hash: openTx });
      if (openRc.status !== 'success') throw new Error(`openRound reverted: ${openTx}`);
      break;
    } catch (e) {
      if (/EpochEnding/.test(String(e?.message ?? e)) && attempt < 2) {
        log({ event: 'q14-open-epoch-ending', attempt });
        await sleep(15000);
        continue;
      }
      throw e;
    }
  }
  noteEvm(openRc);
  round = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'lastRound' });
  timing = (await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'timing', args: [round] })).map(Number);
  const [openBlock, commitEnd, ackEnd, revealEnd, reconEnd] = timing;
  out.round = Number(round);
  out.timing = { openBlock, commitEnd, ackEnd, revealEnd, reconEnd };
  out.txs = { openRound: openTx };
  out.blocks = { openRound: Number(openRc.blockNumber) };
  log({ event: 'q14-opened', env: env.label, round: Number(round), openTx, ...out.timing });

  // Router request via the consumer, bound to THIS round (checked).
  const tag = `0x${randomBytes(32).toString('hex')}`;
  const callbackGas = 150000;
  const fee = await publicClient.readContract({ address: env.router, abi: routerAbi, functionName: 'quote', args: [callbackGas] });
  const reqTx = await runnerWallet.writeContract({
    address: consumer, abi: consumerAbi, functionName: 'requestVia',
    args: [env.router, callbackGas, tag], account: runner, value: 1000000000000000n, gasPrice, type: 'legacy',
  });
  const reqRc = await publicClient.waitForTransactionReceipt({ hash: reqTx });
  if (reqRc.status !== 'success') throw new Error(`requestVia reverted: ${reqTx}`);
  noteEvm(reqRc);
  const reqId = await publicClient.readContract({ address: env.router, abi: routerAbi, functionName: 'nextId' });
  const req = await publicClient.readContract({ address: env.router, abi: routerAbi, functionName: 'requestOf', args: [reqId] });
  if (Number(req[1]) !== Number(round)) throw new Error(`request bound to round ${req[1]}, not the Q14 round ${round}`);
  if (req[0].toLowerCase() !== consumer.toLowerCase()) throw new Error(`request consumer is ${req[0]}, not ${consumer}`);
  out.request = { id: Number(reqId), round: Number(req[1]), tag, callbackGas, feeWei: fee.toString(), tx: reqTx, block: Number(reqRc.blockNumber) };
  log({ event: 'q14-requested', env: env.label, id: Number(reqId), round: Number(round), tx: reqTx });

  // Guest commit (valid ML-DSA sig, deadline far in the future).
  let secret;
  do { secret = randomScalar(); } while (secret >= P);
  const domSecret = keccak256(stringToHex('ASTRAGAL_SECRET_V1'));
  const secretCommit = keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'address' }, { type: 'uint256' }],
    [domSecret, 9800n, env.core, round, guestEvmAcct.address, secret],
  ));
  const deadline = BigInt(Number(await publicClient.getBlockNumber()) + 1000);
  const digest = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'digestGuest', args: [round, guestEvmAcct.address, secretCommit, deadline] });
  const sig = pqSign(guestUnified.pqc.secretKey, digest);
  const commitTx = await runnerWallet.writeContract({
    address: env.core, abi: coreAbi, functionName: 'commitGuest',
    args: [round, guestEvmAcct.address, secretCommit, deadline, sig],
    account: runner, gas: 1500000n, gasPrice, type: 'legacy',
  });
  const commitRc = await publicClient.waitForTransactionReceipt({ hash: commitTx });
  if (commitRc.status !== 'success') throw new Error(`commitGuest reverted: ${commitTx}`);
  noteEvm(commitRc);
  out.txs.commitGuest = commitTx;
  out.blocks.commitGuest = Number(commitRc.blockNumber);
  log({ event: 'q14-committed', env: env.label, round: Number(round), tx: commitTx });

  // Reveal inside [commitEnd, ackEnd), then finalize at revealEnd.
  await waitBlock(BigInt(commitEnd), 'commitEnd');
  const revealTx = await runnerWallet.writeContract({
    address: env.core, abi: coreAbi, functionName: 'revealGuest',
    args: [round, guestEvmAcct.address, secret], account: runner, gas: 500000n, gasPrice, type: 'legacy',
  });
  const revealRc = await publicClient.waitForTransactionReceipt({ hash: revealTx });
  if (revealRc.status !== 'success') throw new Error(`revealGuest reverted: ${revealTx}`);
  noteEvm(revealRc);
  out.txs.revealGuest = revealTx;
  out.blocks.revealGuest = Number(revealRc.blockNumber);
  log({ event: 'q14-revealed', env: env.label, round: Number(round), tx: revealTx });
  await waitBlock(BigInt(revealEnd), 'revealEnd');
  const finTx = await runnerWallet.writeContract({ address: env.core, abi: coreAbi, functionName: 'finalize', args: [round], account: runner, gasPrice, type: 'legacy' });
  const finRc = await publicClient.waitForTransactionReceipt({ hash: finTx });
  if (finRc.status !== 'success') throw new Error(`finalize reverted: ${finTx}`);
  noteEvm(finRc);
  out.txs.finalize = finTx;
  out.blocks.finalize = Number(finRc.blockNumber);
  const status = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'status', args: [round] });
  const [value, ready] = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'randomness', args: [round] });
  const [anchorsIncluded, guestsIncluded] = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'strength', args: [round] });
  const isStrong = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'isStrong', args: [round] });
  // Local recompute of the round value (guest-only: acc = single TERM).
  const domTerm = keccak256(stringToHex('ASTRAGAL_TERM_V1'));
  const domOut = keccak256(stringToHex('ASTRAGAL_OUT_V1'));
  const term = keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'uint64' }, { type: 'address' }, { type: 'uint256' }],
    [domTerm, round, guestEvmAcct.address, secret],
  ));
  const expected = keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'uint8' }, { type: 'uint16' }],
    [domOut, 9800n, env.core, round, term, anchorsIncluded, guestsIncluded],
  ));
  const valueOk = value.toLowerCase() === expected.toLowerCase();
  out.finalize = { tx: finTx, block: Number(finRc.blockNumber), status: Number(status), ready, value, expectedValue: expected, valueOk, anchorsIncluded, guestsIncluded, isStrong };
  log({ event: 'q14-finalized', env: env.label, round: Number(round), status: Number(status), ready, valueOk, isStrong });
  if (Number(status) !== 2 || !ready || !valueOk) throw new Error('Q14 round verification failed (status != Finalized, not ready, or value mismatch)');

  // Fulfil + verify: result == derive(round, consumer, tag); consumer recorded it.
  const fulfilTx = await runnerWallet.writeContract({ address: env.router, abi: routerAbi, functionName: 'fulfil', args: [reqId], account: runner, gasPrice, type: 'legacy' });
  const fulfilRc = await publicClient.waitForTransactionReceipt({ hash: fulfilTx });
  if (fulfilRc.status !== 'success') throw new Error(`fulfil reverted: ${fulfilTx}`);
  noteEvm(fulfilRc);
  const [, result, callbackOk] = await publicClient.readContract({ address: env.router, abi: routerAbi, functionName: 'resultOf', args: [reqId] });
  const derived = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'derive', args: [round, consumer, tag] });
  const [lastId, lastResult, gotCallback] = await Promise.all([
    publicClient.readContract({ address: consumer, abi: consumerAbi, functionName: 'lastId' }),
    publicClient.readContract({ address: consumer, abi: consumerAbi, functionName: 'lastResult' }),
    publicClient.readContract({ address: consumer, abi: consumerAbi, functionName: 'gotCallback' }),
  ]);
  // Consumer separation (read-only): a different consumer / tag derives differently.
  const otherTag = `0x${randomBytes(32).toString('hex')}`;
  const derivedOtherTag = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'derive', args: [round, consumer, otherTag] });
  const derivedOtherConsumer = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'derive', args: [round, runner.address, tag] });
  const fulfilOk = result.toLowerCase() === derived.toLowerCase()
    && gotCallback && Number(lastId) === Number(reqId) && lastResult.toLowerCase() === result.toLowerCase()
    && callbackOk && derivedOtherTag.toLowerCase() !== result.toLowerCase()
    && derivedOtherConsumer.toLowerCase() !== result.toLowerCase();
  out.fulfil = {
    tx: fulfilTx, block: Number(fulfilRc.blockNumber), result, derived, callbackOk,
    consumerCallback: { lastId: Number(lastId), lastResult, gotCallback },
    separation: { otherTagDerivesDifferent: derivedOtherTag.toLowerCase() !== result.toLowerCase(), otherConsumerDerivesDifferent: derivedOtherConsumer.toLowerCase() !== result.toLowerCase() },
    fulfilOk,
  };
  log({ event: 'q14-fulfilled', env: env.label, id: Number(reqId), tx: fulfilTx, result, derived, callbackOk, gotCallback, fulfilOk });
  if (!fulfilOk) throw new Error('Q14 fulfil verification failed');
  // Pull the fulfiller fee (proves the pull-payment path; excess escrow stays claimable by the consumer).
  const claimableBefore = await publicClient.readContract({ address: env.router, abi: routerAbi, functionName: 'claimable', args: [runner.address] });
  if (claimableBefore > 0n) {
    const wdTx = await runnerWallet.writeContract({ address: env.router, abi: routerAbi, functionName: 'withdraw', account: runner, gasPrice, type: 'legacy' });
    const wdRc = await publicClient.waitForTransactionReceipt({ hash: wdTx });
    if (wdRc.status !== 'success') throw new Error(`router withdraw reverted: ${wdTx}`);
    noteEvm(wdRc);
    out.fulfil.withdraw = { tx: wdTx, block: Number(wdRc.blockNumber), amountWei: claimableBefore.toString() };
  }
  out.note = 'GUEST-ONLY round (no anchors, no seats acked): proves the router fulfil end to end. NOT a strong round (isStrong=false); strong rounds need the house committee.';
  return out;
}

// ---- Q15 ----
async function runQ15(envName) {
  const env = ENVS[envName];
  const out = { env: env.label, core: env.core, views: env.views };
  let openTx, openRc, round, timing;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      openTx = await runnerWallet.writeContract({ address: env.core, abi: coreAbi, functionName: 'openRound', account: runner, gasPrice, type: 'legacy' });
      openRc = await publicClient.waitForTransactionReceipt({ hash: openTx });
      if (openRc.status !== 'success') throw new Error(`openRound reverted: ${openTx}`);
      break;
    } catch (e) {
      if (/EpochEnding/.test(String(e?.message ?? e)) && attempt < 2) { await sleep(15000); continue; }
      throw e;
    }
  }
  noteEvm(openRc);
  round = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'lastRound' });
  timing = (await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'timing', args: [round] })).map(Number);
  const [openBlock, commitEnd, ackEnd, revealEnd, reconEnd] = timing;
  out.round = Number(round);
  out.timing = { openBlock, commitEnd, ackEnd, revealEnd, reconEnd };
  out.txs = { openRound: openTx };
  out.blocks = { openRound: Number(openRc.blockNumber) };
  log({ event: 'q15-opened', env: env.label, round: Number(round), openTx, ...out.timing });

  // Expired attempt 1: VALID ML-DSA sig, deadline already past.
  const secret = randomScalar();
  const domSecret = keccak256(stringToHex('ASTRAGAL_SECRET_V1'));
  const secretCommit = keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'address' }, { type: 'uint256' }],
    [domSecret, 9800n, env.core, round, guestEvmAcct.address, secret],
  ));
  const head = Number(await publicClient.getBlockNumber());
  const expiredDeadline = BigInt(head - 10);
  const digest = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'digestGuest', args: [round, guestEvmAcct.address, secretCommit, expiredDeadline] });
  const sig = pqSign(guestUnified.pqc.secretKey, digest);
  const calldata = encodeFunctionData({ abi: coreAbi, functionName: 'commitGuest', args: [round, guestEvmAcct.address, secretCommit, expiredDeadline, sig] });
  // Pre-proof: eth_call at latest head must revert with the Expired() selector.
  const pre = await ethCallRevert(env.core, calldata, 'latest');
  if (pre.ok || pre.data?.slice(0, 10).toLowerCase() !== EXPIRED_SELECTOR) {
    throw new Error(`Q15 pre-check did not revert Expired: ${JSON.stringify(pre)}`);
  }
  const tx1 = await runnerWallet.sendTransaction({ account: runner, to: env.core, data: calldata, gas: 1500000n, gasPrice, type: 'legacy' });
  const rc1 = await publicClient.waitForTransactionReceipt({ hash: tx1 });
  noteEvm(rc1);
  if (rc1.status !== 'reverted') throw new Error(`Q15 expired commit did NOT revert (status=${rc1.status}): ${tx1}`);
  // Post-proof: eth_call the same calldata AT the mined block.
  const post = await ethCallRevert(env.core, calldata, `0x${Number(rc1.blockNumber).toString(16)}`);
  const postExpired = !post.ok && post.data?.slice(0, 10).toLowerCase() === EXPIRED_SELECTOR;
  out.expiredAttemptValidSig = {
    tx: tx1, block: Number(rc1.blockNumber), status: rc1.status, gasUsed: rc1.gasUsed.toString(),
    deadline: Number(expiredDeadline), headAtSigning: head,
    preCallRevertData: pre.data, postCallAtMinedBlockRevertData: post.data,
    postCallExpired: postExpired, expiredSelector: EXPIRED_SELECTOR,
  };
  log({ event: 'q15-expired-valid-sig', env: env.label, tx: tx1, block: Number(rc1.blockNumber), postExpired });
  if (!postExpired) throw new Error(`Q15 mined-block eth_call did not revert Expired: ${JSON.stringify(post)}`);

  // Expired attempt 2: GARBAGE signature, deadline already past — proves
  // Expired() is checked BEFORE _requireSig (a late payload can never be
  // smuggled in on a valid signature, nor on an invalid one).
  const garbageSig = `0x${'ab'.repeat(4627)}`;
  const calldata2 = encodeFunctionData({ abi: coreAbi, functionName: 'commitGuest', args: [round, guestEvmAcct.address, secretCommit, expiredDeadline, garbageSig] });
  const pre2 = await ethCallRevert(env.core, calldata2, 'latest');
  if (pre2.ok || pre2.data?.slice(0, 10).toLowerCase() !== EXPIRED_SELECTOR) {
    throw new Error(`Q15 garbage-sig pre-check did not revert Expired: ${JSON.stringify(pre2)}`);
  }
  const tx2 = await runnerWallet.sendTransaction({ account: runner, to: env.core, data: calldata2, gas: 1500000n, gasPrice, type: 'legacy' });
  const rc2 = await publicClient.waitForTransactionReceipt({ hash: tx2 });
  noteEvm(rc2);
  if (rc2.status !== 'reverted') throw new Error(`Q15 garbage-sig expired commit did NOT revert: ${tx2}`);
  out.expiredAttemptGarbageSig = {
    tx: tx2, block: Number(rc2.blockNumber), status: rc2.status, gasUsed: rc2.gasUsed.toString(),
    deadline: Number(expiredDeadline), preCallRevertData: pre2.data, expiredSelector: EXPIRED_SELECTOR,
  };
  log({ event: 'q15-expired-garbage-sig', env: env.label, tx: tx2, block: Number(rc2.blockNumber) });

  // Close the empty round cleanly: finalize -> Failed.
  await waitBlock(BigInt(revealEnd), 'revealEnd');
  const finTx = await runnerWallet.writeContract({ address: env.core, abi: coreAbi, functionName: 'finalize', args: [round], account: runner, gasPrice, type: 'legacy' });
  const finRc = await publicClient.waitForTransactionReceipt({ hash: finTx });
  if (finRc.status !== 'success') throw new Error(`Q15 finalize reverted: ${finTx}`);
  noteEvm(finRc);
  const status = await publicClient.readContract({ address: env.views, abi: viewsAbi, functionName: 'status', args: [round] });
  out.txs.finalize = finTx;
  out.blocks.finalize = Number(finRc.blockNumber);
  out.finalStatus = Number(status);
  log({ event: 'q15-closed', env: env.label, round: Number(round), status: Number(status) });
  if (Number(status) !== 3) throw new Error(`Q15 round did not end Failed, status=${status}`);
  return out;
}

// ---- evidence + spend ----
async function loadEvidence() {
  try { return await loadJson(EVIDENCE_PATH); } catch {
    return { suite: 'live-suite Q14/Q15', network: 'diana-testnet', chainId: CHAIN_ID, runner: null, guest: null, envs: {} };
  }
}
async function recordSpend(envLabel, purpose) {
  const costWei = spend.evmGasWei + spend.cosmosFeesWei;
  const entry = {
    probe: 'live-suite-q14-q15', purpose, env: envLabel,
    costQor: parseFloat(qor(costWei)),
    breakdownQor: { evmGas: qor(spend.evmGasWei), cosmosFees: qor(spend.cosmosFeesWei) },
    at: new Date().toISOString(),
  };
  const spendDoc = await loadJson(SPEND_PATH);
  spendDoc.entries.push(entry);
  spendDoc.totalDrawnQor = Math.round((parseFloat(spendDoc.totalDrawnQor ?? 0) + entry.costQor) * 1e12) / 1e12;
  await saveJson(SPEND_PATH, spendDoc);
  log({ event: 'spend-recorded', ...entry, totalDrawnQor: spendDoc.totalDrawnQor });
  spend.evmGasWei = 0n; spend.cosmosFeesWei = 0n;
}

async function main() {
  await loadAbis();
  const envArg = flag('--env') ?? 'both';
  const only = flag('--only'); // q14 | q15 | null
  const setupOnly = has('--setup-only');
  const skipSetup = has('--skip-setup');
  const envs = envArg === 'both' ? ['lab', 'live'] : [envArg];
  for (const e of envs) if (!ENVS[e]) throw new Error(`unknown env ${e}`);
  const evidence = await loadEvidence();
  for (const envName of envs) {
    if (!skipSetup) await setup(envName);
    else await loadAccounts();
    evidence.runner = state.runner;
    evidence.guest = state.guest;
    evidence.envs[envName] = evidence.envs[envName] ?? {};
    if (setupOnly) { await saveJson(EVIDENCE_PATH, evidence); await recordSpend(ENVS[envName].label, `live-suite-setup-${envName}`); continue; }
    if (!only || only === 'q14') {
      evidence.envs[envName].q14 = await runQ14(envName);
      await saveJson(EVIDENCE_PATH, evidence);
    }
    if (!only || only === 'q15') {
      evidence.envs[envName].q15 = await runQ15(envName);
      await saveJson(EVIDENCE_PATH, evidence);
    }
    evidence.envs[envName].completedAt = new Date().toISOString();
    await saveJson(EVIDENCE_PATH, evidence);
    await recordSpend(ENVS[envName].label, `live-suite-${envName}-${only ?? 'q14-q15'}`);
    log({ event: 'env-done', env: ENVS[envName].label });
  }
  guestUnified.pqc.secretKey.fill(0);
  log({ event: 'DONE' });
}

main().catch((e) => { console.error(e.stack ?? e.message); process.exit(1); });
