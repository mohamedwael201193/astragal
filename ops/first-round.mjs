// ops/first-round.mjs — FIRST LIVE ROUND on Diana (Builder 1, Phase 6 step 10).
//
//   node ops/first-round.mjs [--secrets <path>] [--guest-fund-qor 1.5]
//
// The deployer's ML-DSA key is registered with possessionProven=false
// (P20), so the deployer cannot sign a guest commit. This script creates
// ONE fresh house-guest account (the minimal Phase 6 step-1 account),
// registers its PQC key WITH proof of possession, opens its EVM window,
// then runs a full LIVE round end to end:
//
//   openRound (deployer) -> commitGuest (guest, real ML-DSA-87 sig)
//   -> wait commitEnd -> revealGuest -> wait revealEnd -> finalize
//   -> randomness(r) ready; value recomputed locally and compared.
//
// This is a GUEST-ONLY round (no anchors, no seats claimed yet): it proves
// the deployment end to end. It is NOT a strong round (isStrong=false);
// strong rounds need the house committee (4 TEAM seats + anchors), which
// is the explicit follow-up (Phase 6 step 1 + step 6).
//
// Secrets: the guest mnemonic is generated in-process and saved to
// ~/workspace/user/files/astragal-house-guest-1.json (mode 600, OUTSIDE
// the repo — never committed, never printed, never logged). The main seed
// is read in-process only, as in ops/rand-probe.mjs. Only addresses,
// tx hashes and balances are printed.
import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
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
  generateMnemonic,
  hexToBech32,
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  signProofOfPossession,
  recommendedGasPriceUqor,
  calculateFee,
} = require('@qorechain/sdk');
const { ml_dsa87 } = require('@noble/post-quantum/ml-dsa.js');

const RPC = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const REST = process.env.REST_URL ?? 'https://api-testnet.qore.host';
const CHAIN_ID = 9800;
const CORE = '0x30bc333b19ad70d485ed7526443b0fb530980e37';
const VIEWS = '0xf8ed91e26ab5e7c38860240517e55b90e21dd8bb';
const KEYS_PC = '0x0000000000000000000000000000000000000a02';
const DEPLOYER_ENV = join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'env-abd70884.txt');
const GUEST_SECRETS = join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'astragal-house-guest-1.json');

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const P = 2n ** 256n - 189n; // Shamir field prime (Spec 2.3)

async function openWindowForGuest({ senderQor1, mnemonic, blocks, maxTxs, maxValueUqor }) {
  // Same flow as ops/window.mjs openWindow (inlined: importing window.mjs
  // would run its CLI main()). Broad window (no allowedTargets).
  const account = await deriveUnifiedAccount(mnemonic);
  const derivedQor1 = hexToBech32(account.evm, 'qor');
  if (derivedQor1 !== senderQor1) throw new Error(`mnemonic derives ${derivedQor1}, not ${senderQor1}`);
  const auth = await fetchJson(`${REST}/cosmos/auth/v1beta1/accounts/${senderQor1}`).catch(() => ({ account: {} }));
  const acct = auth.account ?? {};
  const accountNumber = BigInt(acct.account_number ?? '0');
  const sequence = BigInt(acct.sequence ?? '0');
  const gasPrice = await recommendedGasPriceUqor({ rest: REST });
  const fee = calculateFee(1_000_000, `${gasPrice}uqor`);
  const { openEvmWindowMsg } = require('@qorechain/sdk');
  const signer = new EthNativeSigner(account, { rest: REST });
  const msg = openEvmWindowMsg({ sender: senderQor1, blocks, maxTxs, maxValue: maxValueUqor });
  const res = await signer.signAndBroadcast(restBroadcaster(REST), {
    chainId: 'qorechain-diana',
    messages: [msg],
    fee,
    accountNumber,
    sequence,
    memo: 'astragal house-guest-1 window',
  });
  if (res.code !== 0) throw new Error(`MsgOpenEVMWindow failed code=${res.code}: ${String(res.rawLog ?? '').slice(0, 300)}`);
  return { txHash: res.transactionHash, code: res.code, height: res.height, gasUsed: String(res.gasUsed ?? ''), gasWanted: String(res.gasWanted ?? '') };
}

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
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tx_bytes: Buffer.from(txBytes).toString('base64'), mode: 'BROADCAST_MODE_SYNC' }),
      });
      const tr = j.tx_response ?? {};
      return {
        code: Number(tr.code ?? 0),
        transactionHash: tr.txhash ?? '',
        height: Number(tr.height ?? 0),
        gasUsed: BigInt(tr.gas_used ?? 0),
        gasWanted: BigInt(tr.gas_wanted ?? 0),
        rawLog: tr.raw_log ?? '',
      };
    },
  };
}

async function loadDeployer() {
  const raw = await readFile(DEPLOYER_ENV, 'utf8');
  const line = raw.split('\n').map((l) => l.replace(/\r$/, '')).find((l) => l.startsWith('seed='));
  if (!line) throw new Error(`no seed= line in ${DEPLOYER_ENV}`);
  const acct = await deriveEvmAccount(line.slice('seed='.length).trim());
  const keyHex = `0x${Buffer.from(acct.privateKey).toString('hex')}`;
  const account = privateKeyToAccount(keyHex);
  acct.privateKey.fill(0);
  return account;
}

async function keyStatus(address) {
  const data = encodeFunctionData({
    abi: [{ type: 'function', name: 'pqcKeyStatus', inputs: [{ type: 'address' }], outputs: [{ type: 'bool' }, { type: 'uint8' }, { type: 'bytes' }, { type: 'bool' }], stateMutability: 'view' }],
    functionName: 'pqcKeyStatus',
    args: [address],
  });
  const ret = await publicClient.call({ to: KEYS_PC, data });
  const [registered, algoId, pk, possessionProven] = decodeAbiParameters(
    [{ type: 'bool' }, { type: 'uint8' }, { type: 'bytes' }, { type: 'bool' }],
    ret.data,
  );
  // viem returns `bytes` as a 0x-hex STRING: byte length is (len-2)/2.
  return { registered, algoId, pkLen: (pk.length - 2) / 2, pk, possessionProven };
}

async function waitBlock(target, label) {
  for (;;) {
    const head = await publicClient.getBlockNumber();
    if (head >= target) {
      log({ event: 'first-round-wait-done', label, head: Number(head), target: Number(target) });
      return head;
    }
    if (Number(head) % 20 === 0) log({ event: 'first-round-waiting', label, head: Number(head), target: Number(target) });
    await sleep(5000);
  }
}

async function main() {
  const viewsAbi = JSON.parse(await readFile(join(ROOT, 'contracts', 'abi', 'AstragalViews.json'), 'utf8')).abi;
  const coreAbi = JSON.parse(await readFile(join(ROOT, 'contracts', 'abi', 'Astragal.json'), 'utf8')).abi;
  const guestFundQor = parseFloat(flag('--guest-fund-qor') ?? '1.5');
  const deployer = await loadDeployer();
  const deployerWallet = createWalletClient({ chain: diana, transport: http(RPC), account: deployer });

  // ---- 1. Guest account (fresh; secrets to a mode-600 file outside the repo).
  const secretsPath = flag('--secrets') ?? GUEST_SECRETS;
  let mnemonic;
  try {
    const saved = JSON.parse(await readFile(secretsPath, 'utf8'));
    if (!saved.mnemonic) throw new Error('no mnemonic in saved guest secrets');
    mnemonic = saved.mnemonic;
    log({ event: 'first-round-guest-reused', secrets: secretsPath });
  } catch (e) {
    if (e.code !== 'ENOENT' && !/no mnemonic/.test(e.message)) throw e;
    mnemonic = generateMnemonic();
    await mkdir(dirname(secretsPath), { recursive: true });
    await writeFile(secretsPath, `${JSON.stringify({ role: 'house-guest-1', note: 'Astragal house guest 1 — TEAM. NEVER commit, print or share this file.', mnemonic }, null, 2)}\n`);
    await chmod(secretsPath, 0o600);
    log({ event: 'first-round-guest-created', secrets: secretsPath });
  }
  const guestUnified = await deriveUnifiedAccount(mnemonic);
  const guestEvm = guestUnified.evm;
  const guestQor1 = hexToBech32(guestEvm, 'qor');
  const guestEvmAcct = await deriveEvmAccount(mnemonic);
  const guestKeyHex = `0x${Buffer.from(guestEvmAcct.privateKey).toString('hex')}`;
  guestEvmAcct.privateKey.fill(0);
  const guest = privateKeyToAccount(guestKeyHex);
  log({ event: 'first-round-guest', evm: guest.address, qor1: guestQor1 });

  // ---- 2. Fund the guest (0.5 QOR) from the deployer.
  let guestBal = await publicClient.getBalance({ address: guest.address });
  let fundTx = null;
  let fundGasCost = 0n;
  if (guestBal < 1000000000000000000n) {
    const gasPrice = (await publicClient.getGasPrice()) * 13n / 10n;
    fundTx = await deployerWallet.sendTransaction({ account: deployer, to: guest.address, value: BigInt(Math.round(guestFundQor * 1e18)), gasPrice, type: 'legacy' });
    const fr = await publicClient.waitForTransactionReceipt({ hash: fundTx });
    if (fr.status !== 'success') throw new Error(`guest fund tx reverted: ${fundTx}`);
    fundGasCost = fr.gasUsed * fr.effectiveGasPrice;
    log({ event: 'first-round-guest-funded', tx: fundTx, block: Number(fr.blockNumber), amountQor: guestFundQor });
  }
  guestBal = await publicClient.getBalance({ address: guest.address });
  log({ event: 'first-round-guest-balance', qor: (Number(guestBal) / 1e18).toFixed(6) });

  // ---- 3. Register the guest PQC key WITH proof of possession.
  let registerTx = null;
  const ks0 = await keyStatus(guest.address);
  log({ event: 'first-round-keystatus-before', ...{ registered: ks0.registered, algoId: ks0.algoId, pkLen: ks0.pkLen, possessionProven: ks0.possessionProven } });
  if (!ks0.registered || !ks0.possessionProven) {
    const proof = signProofOfPossession({ chainId: 'qorechain-diana', account: guestQor1, keypair: guestUnified.pqc });
    const msg = buildRegisterPqcKeyMsg(guestQor1, { pqcKeypair: guestUnified.pqc, proofOfPossession: proof });
    const auth = await fetchJson(`${REST}/cosmos/auth/v1beta1/accounts/${guestQor1}`).catch(() => ({ account: {} }));
    const acct = auth.account ?? {};
    const accountNumber = BigInt(acct.account_number ?? '0');
    const sequence = BigInt(acct.sequence ?? '0');
    const gasPrice = await recommendedGasPriceUqor({ rest: REST });
    const fee = calculateFee(1_000_000, `${gasPrice}uqor`);
    const signer = new EthNativeSigner(guestUnified, { rest: REST });
    const res = await signer.signAndBroadcast(restBroadcaster(REST), {
      chainId: 'qorechain-diana',
      messages: [msg],
      fee,
      accountNumber,
      sequence,
      memo: 'astragal house-guest-1 pqc register',
    });
    if (res.code !== 0) throw new Error(`MsgRegisterPQCKeyV2 failed code=${res.code}: ${String(res.rawLog ?? '').slice(0, 300)}`);
    registerTx = res.transactionHash;
    log({ event: 'first-round-registered', tx: registerTx, height: res.height });
    // Poll until the key status shows the registration.
    for (let i = 0; i < 24; i++) {
      await sleep(5000);
      const ks = await keyStatus(guest.address);
      if (ks.registered) break;
      if (i === 23) throw new Error('PQC registration not visible after 2 min');
    }
  }
  const ks1 = await keyStatus(guest.address);
  log({ event: 'first-round-keystatus-after', ...{ registered: ks1.registered, algoId: ks1.algoId, pkLen: ks1.pkLen, possessionProven: ks1.possessionProven } });
  if (!ks1.registered || ks1.algoId !== 1 || ks1.pkLen !== 2592 || !ks1.possessionProven) {
    throw new Error(`guest key status not PoP-true: ${JSON.stringify({ registered: ks1.registered, algoId: ks1.algoId, pkLen: ks1.pkLen, possessionProven: ks1.possessionProven })}`);
  }
  if (ks1.pk.toLowerCase() !== `0x${Buffer.from(guestUnified.pqc.publicKey).toString('hex')}`.toLowerCase()) {
    throw new Error('registered PQC key != locally derived key');
  }

  // ---- 4. Open the guest's EVM window (its own account needs one).
  // Reuse a live window recorded in ops/guest-window.json: each open costs
  // ~0.15 QOR in Cosmos fees and a window covers 17,280 blocks / 10 txs.
  // The spending_rules REST endpoint does NOT know this account, so the
  // file is the source of truth (house account; txsUsed tracked here).
  const WINDOW_FILE = join(ROOT, 'ops', 'guest-window.json');
  const headNow = Number(await publicClient.getBlockNumber());
  let win = null;
  let windowState = null;
  try { windowState = JSON.parse(await readFile(WINDOW_FILE, 'utf8')); } catch { windowState = null; }
  if (!flag('--force-window') && windowState?.txHash && windowState.openedHeight && headNow < windowState.openedHeight + (windowState.blocks ?? 17280) && (windowState.txsUsed ?? 0) + 2 <= (windowState.maxTxs ?? 10)) {
    win = { txHash: windowState.txHash, reused: true };
    log({ event: 'first-round-window-reused', txHash: win.txHash, openedHeight: windowState.openedHeight, validUntil: windowState.openedHeight + (windowState.blocks ?? 17280), txsUsed: windowState.txsUsed ?? 0 });
  } else {
    win = await openWindowForGuest({ senderQor1: guestQor1, mnemonic, blocks: 17280, maxTxs: 10, maxValueUqor: (1n * 10n ** 18n).toString() });
    log({ event: 'first-round-guest-window', ...win });
    // Inclusion height: sync-mode broadcast returns height 0; fetch it.
    let openedHeight = 0;
    for (let i = 0; i < 12; i++) {
      await sleep(5000);
      const txq = await fetchJson(`${REST}/cosmos/tx/v1beta1/txs/${win.txHash}`).catch(() => null);
      if (txq?.tx_response?.height && Number(txq.tx_response.height) > 0) { openedHeight = Number(txq.tx_response.height); break; }
    }
    if (!openedHeight) throw new Error('window tx inclusion height not found');
    windowState = { txHash: win.txHash, openedHeight, blocks: 17280, maxTxs: 10, txsUsed: 0, account: guestQor1 };
    await writeFile(WINDOW_FILE, `${JSON.stringify(windowState, null, 2)}\n`);
  }

  // ---- 5. The round.
  const gasPrice = (await publicClient.getGasPrice()) * 13n / 10n;
  const guestWallet = createWalletClient({ chain: diana, transport: http(RPC), account: guest });
  const openTx = await deployerWallet.writeContract({ address: CORE, abi: coreAbi, functionName: 'openRound', account: deployer, gasPrice, type: 'legacy' });
  const openRc = await publicClient.waitForTransactionReceipt({ hash: openTx });
  if (openRc.status !== 'success') throw new Error(`openRound reverted: ${openTx}`);
  const round = await publicClient.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'lastRound' });
  const timing = await publicClient.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'timing', args: [round] });
  const [openBlock, commitEnd, ackEnd, revealEnd, reconEnd] = timing.map(Number);
  log({ event: 'first-round-opened', round: Number(round), openTx, block: Number(openRc.blockNumber), openBlock, commitEnd, ackEnd, revealEnd, reconEnd });

  // Guest secret (uniform < P) + commitment.
  let secret;
  do {
    secret = BigInt(`0x${randomBytes(32).toString('hex')}`);
  } while (secret >= P);
  const domSecret = keccak256(stringToHex('ASTRAGAL_SECRET_V1'));
  const secretCommit = keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'address' }, { type: 'uint256' }],
    [domSecret, 9800n, CORE, round, guest.address, secret],
  ));
  const deadline = BigInt(Number(await publicClient.getBlockNumber()) + 1000);
  const digest = await publicClient.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'digestGuest', args: [round, guest.address, secretCommit, deadline] });
  const msgBytes = new TextEncoder().encode(`qorechain-msg-v1|qorechain-diana|0x${digest.slice(2).toLowerCase()}`);
  if (msgBytes.length !== 99) throw new Error(`pqMessage is ${msgBytes.length} bytes, expected 99`);
  const sig = ml_dsa87.sign(msgBytes, guestUnified.pqc.secretKey, { extraEntropy: false });
  if (sig.length !== 4627) throw new Error(`sig is ${sig.length} bytes, expected 4627`);
  const commitTx = await guestWallet.writeContract({
    address: CORE, abi: coreAbi, functionName: 'commitGuest',
    args: [round, guest.address, secretCommit, deadline, `0x${Buffer.from(sig).toString('hex')}`],
    account: guest, gas: 1500000n, gasPrice, type: 'legacy',
  });
  const commitRc = await publicClient.waitForTransactionReceipt({ hash: commitTx });
  if (commitRc.status !== 'success') throw new Error(`commitGuest reverted: ${commitTx}`);
  log({ event: 'first-round-guest-committed', round: Number(round), commitTx, block: Number(commitRc.blockNumber) });

  await waitBlock(BigInt(commitEnd), 'commitEnd');
  const revealTx = await guestWallet.writeContract({
    address: CORE, abi: coreAbi, functionName: 'revealGuest',
    args: [round, guest.address, secret],
    account: guest, gas: 500000n, gasPrice, type: 'legacy',
  });
  const revealRc = await publicClient.waitForTransactionReceipt({ hash: revealTx });
  if (revealRc.status !== 'success') throw new Error(`revealGuest reverted: ${revealTx}`);
  log({ event: 'first-round-guest-revealed', round: Number(round), revealTx, block: Number(revealRc.blockNumber) });
  if (windowState) {
    windowState.txsUsed = (windowState.txsUsed ?? 0) + 2;
    await writeFile(WINDOW_FILE, `${JSON.stringify(windowState, null, 2)}\n`);
  }

  await waitBlock(BigInt(revealEnd), 'revealEnd');
  const finTx = await deployerWallet.writeContract({ address: CORE, abi: coreAbi, functionName: 'finalize', args: [round], account: deployer, gasPrice, type: 'legacy' });
  const finRc = await publicClient.waitForTransactionReceipt({ hash: finTx });
  if (finRc.status !== 'success') throw new Error(`finalize reverted: ${finTx}`);
  log({ event: 'first-round-finalized', round: Number(round), finTx, block: Number(finRc.blockNumber) });

  // ---- 6. Verify: status, randomness, local recompute.
  const status = await publicClient.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'status', args: [round] });
  const [value, ready] = await publicClient.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'randomness', args: [round] });
  const [anchorsIncluded, guestsIncluded] = await publicClient.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'strength', args: [round] });
  const isStrong = await publicClient.readContract({ address: VIEWS, abi: viewsAbi, functionName: 'isStrong', args: [round] });
  const domTerm = keccak256(stringToHex('ASTRAGAL_TERM_V1'));
  const domOut = keccak256(stringToHex('ASTRAGAL_OUT_V1'));
  const term = keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'uint64' }, { type: 'address' }, { type: 'uint256' }],
    [domTerm, round, guest.address, secret],
  ));
  const expected = keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'uint8' }, { type: 'uint16' }],
    [domOut, 9800n, CORE, round, term, 0, 1],
  ));
  const valueOk = value.toLowerCase() === expected.toLowerCase();
  log({ event: 'first-round-verified', round: Number(round), status, ready, isStrong, anchorsIncluded, guestsIncluded, value, expected, valueOk });
  if (Number(status) !== 2 || !ready || !valueOk) throw new Error('round verification failed (status != Finalized, not ready, or value mismatch)');

  // ---- 7. Records.
  const evidence = {
    round: Number(round),
    network: 'diana-testnet',
    chainId: CHAIN_ID,
    core: CORE,
    views: VIEWS,
    deployer: deployer.address,
    guest: guest.address,
    guestQor1,
    guestRegisterTx: registerTx,
    guestWindowTx: win.txHash ?? null,
    openBlock, commitEnd, ackEnd, revealEnd, reconEnd,
    txs: { open: openTx, commitGuest: commitTx, revealGuest: revealTx, finalize: finTx, ...(fundTx ? { fundGuest: fundTx } : {}) },
    blocks: { open: Number(openRc.blockNumber), commitGuest: Number(commitRc.blockNumber), revealGuest: Number(revealRc.blockNumber), finalize: Number(finRc.blockNumber) },
    value, expectedValue: expected, valueOk,
    anchorsIncluded, guestsIncluded, isStrong,
    note: 'GUEST-ONLY first round (no anchors, no seats): proves the LIVE deployment end to end. NOT a strong round (isStrong=false); strong rounds need the house committee.',
  };
  await mkdir(join(ROOT, 'evidence', 'rounds'), { recursive: true });
  await writeFile(join(ROOT, 'evidence', 'rounds', `${CORE.slice(2, 10).toLowerCase()}-live-${Number(round)}.json`), `${JSON.stringify(evidence, null, 2)}\n`);
  log({ event: 'first-round-evidence', file: `evidence/rounds/${CORE.slice(2, 10).toLowerCase()}-live-${Number(round)}.json` });

  const guestBalEnd = await publicClient.getBalance({ address: guest.address });
  const guestEvmGas = commitRc.gasUsed * commitRc.effectiveGasPrice + revealRc.gasUsed * revealRc.effectiveGasPrice;
  const deployerGas = openRc.gasUsed * openRc.effectiveGasPrice + finRc.gasUsed * finRc.effectiveGasPrice + fundGasCost;
  // Guest balance math: funding F - final balance B - guest EVM gas = Cosmos
  // fees (registration + window open), paid from the same account.
  const funded = BigInt(Math.round(guestFundQor * 1e18));
  const cosmosFeesApprox = funded > guestBalEnd + guestEvmGas ? funded - guestBalEnd - guestEvmGas : 0n;
  const spendPath = join(ROOT, 'ops', 'spend.json');
  const spend = JSON.parse(await readFile(spendPath, 'utf8'));
  spend.entries.push({
    probe: 'P6-first-round',
    purpose: 'first-live-round-live-guest-only',
    round: Number(round),
    txs: [openTx, commitTx, revealTx, finTx, ...(fundTx ? [fundTx] : []), ...(registerTx ? [registerTx] : [])],
    costQor: parseFloat(((Number(deployerGas) + Number(guestEvmGas) + Number(cosmosFeesApprox)) / 1e18).toFixed(9)),
    breakdownQor: {
      deployerEvmGas: (Number(deployerGas) / 1e18).toFixed(9),
      guestEvmGas: (Number(guestEvmGas) / 1e18).toFixed(9),
      guestCosmosFeesApprox: (Number(cosmosFeesApprox) / 1e18).toFixed(9),
    },
    at: new Date().toISOString(),
  });
  spend.totalDrawnQor = Math.round((parseFloat(spend.totalDrawnQor) + parseFloat(spend.entries[spend.entries.length - 1].costQor)) * 1e12) / 1e12;
  await writeFile(spendPath, `${JSON.stringify(spend, null, 2)}\n`);
  log({ event: 'first-round-spend', totalDrawnQor: spend.totalDrawnQor, capQor: spend.spendCapQor });

  // Wipe in-memory secrets.
  guestUnified.pqc.secretKey.fill(0);
  log({ event: 'first-round-DONE', round: Number(round), value });
}

main().catch((e) => {
  console.error(e.stack ?? e.message);
  process.exit(1);
});
