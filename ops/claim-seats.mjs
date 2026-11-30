// ops/claim-seats.mjs — Phase 6 steps 1+6: house keepers claim LIVE seats 1-4.
//
//   node ops/claim-seats.mjs [--seats 1,2,3,4] [--fund-qor 0.5]
//
// For each seat: create a fresh house-keeper account (mnemonic generated
// in-process, saved mode-600 to ~/workspace/user/files/
// astragal-house-keeper-<n>.json — NEVER committed/printed), fund it,
// register its PQC key WITH proof of possession, generate + register its
// ML-KEM-1024 key (by CLI, as the spec requires), then claim the seat
// with the 1 QOR LIVE bond PAID BY THE DEPLOYER (msg.sender is the funder;
// the keeper only signs the claim digest). Seats are TEAM-HEAVY at launch
// (4 TEAM seats, seat 5 free for the first outsider) — labelled everywhere.
//
// Prerequisite: the LIVE deployment (contracts/deployments/diana.json).
// Run BEFORE the first round: openRound reverts CommitteeNotReady() below
// A=4 occupied seats.
import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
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
  fetchKemKey,
  pqcMsg,
} = require('@qorechain/sdk');
const { ml_dsa87 } = require('@noble/post-quantum/ml-dsa.js');
const { sealKeysFromSeed } = requireKeeper('@qorechain/qoreseal');

const RPC = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const REST = process.env.REST_URL ?? 'https://api-testnet.qore.host';
const CHAIN_ID = 9800;
const REGISTRY = '0x3eff1e73cd3982ec38fb7bf3de8b8e6346d206cc';
const KEYS_PC = '0x0000000000000000000000000000000000000a02';
const KEEPER_BOND = 1000000000000000000n; // 1 QOR (LIVE, Spec 2.3)
const DEPLOYER_ENV = join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'env-abd70884.txt');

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
  // Raw eth_call to the 0x0A02 precompile (proven in first-round.mjs).
  // viem returns `bytes` as a 0x-hex string: byte length is (len-2)/2.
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
  return { registered, algoId, pkLen: (pk.length - 2) / 2, pk, possessionProven };
}

async function cosmosSend(signer, messages, memo) {
  const senderQor1 = signer.address;
  const auth = await fetchJson(`${REST}/cosmos/auth/v1beta1/accounts/${senderQor1}`).catch(() => ({ account: {} }));
  const acct = auth.account ?? {};
  const accountNumber = BigInt(acct.account_number ?? '0');
  const sequence = BigInt(acct.sequence ?? '0');
  const gasPrice = await recommendedGasPriceUqor({ rest: REST });
  const fee = calculateFee(1_000_000, `${gasPrice}uqor`);
  const res = await signer.signAndBroadcast(restBroadcaster(REST), {
    chainId: 'qorechain-diana',
    messages,
    fee,
    accountNumber,
    sequence,
    memo,
  });
  if (res.code !== 0) throw new Error(`Cosmos tx failed code=${res.code}: ${String(res.rawLog ?? '').slice(0, 300)}`);
  return res.transactionHash;
}

async function main() {
  const seats = (flag('--seats') ?? '1,2,3,4').split(',').map((s) => Number(s.trim()));
  const fundQor = parseFloat(flag('--fund-qor') ?? '0.5');
  const regAbi = JSON.parse(await readFile(join(ROOT, 'contracts', 'abi', 'KeeperRegistry.json'), 'utf8')).abi;
  const deployer = await loadDeployer();
  const deployerWallet = createWalletClient({ chain: diana, transport: http(RPC), account: deployer });
  const gasPrice = (await publicClient.getGasPrice()) * 13n / 10n;
  const results = [];
  let deployerGas = 0n;

  for (const seat of seats) {
    // ---- 1. Keeper account (fresh; secrets mode-600 outside the repo).
    const secretsPath = join(process.env.HOME ?? '', 'workspace', 'user', 'files', `astragal-house-keeper-${seat}.json`);
    let mnemonic;
    let kemSeedHex;
    try {
      const saved = JSON.parse(await readFile(secretsPath, 'utf8'));
      mnemonic = saved.mnemonic;
      kemSeedHex = saved.kemSeedHex;
      if (!mnemonic || !kemSeedHex) throw new Error('incomplete keeper secrets');
      log({ event: 'claim-seats-reused', seat, secrets: secretsPath });
    } catch (e) {
      if (e.code !== 'ENOENT' && !/incomplete/.test(e.message)) throw e;
      mnemonic = generateMnemonic();
      kemSeedHex = randomBytes(32).toString('hex');
      await mkdir(dirname(secretsPath), { recursive: true });
      await writeFile(secretsPath, `${JSON.stringify({ role: `house-keeper-${seat}`, note: 'Astragal house keeper — TEAM. NEVER commit, print or share this file.', mnemonic, kemSeedHex }, null, 2)}\n`);
      await chmod(secretsPath, 0o600);
      log({ event: 'claim-seats-created', seat, secrets: secretsPath });
    }
    const unified = await deriveUnifiedAccount(mnemonic);
    const keeperEvm = unified.evm;
    const keeperQor1 = hexToBech32(keeperEvm, 'qor');
    log({ event: 'claim-seats-keeper', seat, evm: keeperEvm, qor1: keeperQor1 });

    // ---- 2. Fund the keeper (Cosmos fees + EVM gas; the bond is paid by the deployer at claim time).
    let bal = await publicClient.getBalance({ address: keeperEvm });
    if (bal < 200000000000000000n) {
      const fundTx = await deployerWallet.sendTransaction({ account: deployer, to: keeperEvm, value: BigInt(Math.round(fundQor * 1e18)), gasPrice, type: 'legacy' });
      const fr = await publicClient.waitForTransactionReceipt({ hash: fundTx });
      if (fr.status !== 'success') throw new Error(`keeper fund tx reverted: ${fundTx}`);
      deployerGas += fr.gasUsed * fr.effectiveGasPrice;
      log({ event: 'claim-seats-funded', seat, tx: fundTx, amountQor: fundQor });
    }

    // ---- 3. Register PQC + PoP (if not already; a second registration is
    // refused AFTER charging a fee, so check first via the precompile).
    const signer = new EthNativeSigner(unified, { rest: REST });
    const ks0 = await keyStatus(keeperEvm);
    log({ event: 'claim-seats-keystatus-before', seat, ...{ registered: ks0.registered, algoId: ks0.algoId, pkLen: ks0.pkLen, possessionProven: ks0.possessionProven } });
    let registerTx = null;
    if (!ks0.registered || !ks0.possessionProven) {
      const proof = signProofOfPossession({ chainId: 'qorechain-diana', account: keeperQor1, keypair: unified.pqc });
      const msg = buildRegisterPqcKeyMsg(keeperQor1, { pqcKeypair: unified.pqc, proofOfPossession: proof });
      registerTx = await cosmosSend(signer, [msg], `astragal house-keeper-${seat} pqc register`);
      log({ event: 'claim-seats-registered', seat, tx: registerTx });
      for (let i = 0; i < 24; i++) {
        await sleep(5000);
        const ks = await keyStatus(keeperEvm);
        if (ks.registered && ks.possessionProven) break;
        if (i === 23) throw new Error('PQC registration not visible after 2 min');
      }
    }
    const ks1 = await keyStatus(keeperEvm);
    if (!ks1.registered || ks1.algoId !== 1 || ks1.pkLen !== 2592 || !ks1.possessionProven) {
      throw new Error(`seat ${seat}: key status not PoP-true: ${JSON.stringify({ registered: ks1.registered, algoId: ks1.algoId, pkLen: ks1.pkLen, possessionProven: ks1.possessionProven })}`);
    }

    // ---- 4. ML-KEM-1024 key: generate + register (hybrid-signed; needs PQC first).
    const kemKeys = sealKeysFromSeed(Buffer.from(kemSeedHex, 'hex'));
    const kemHash = keccak256(`0x${Buffer.from(kemKeys.mlkemPublicKey).toString('hex')}`);
    let kemTx = null;
    let onChainKem = null;
    try {
      onChainKem = await fetchKemKey({ rest: REST, address: keeperQor1 });
    } catch {
      onChainKem = null;
    }
    const kemMatches = Boolean(onChainKem?.found && onChainKem.key && `0x${Buffer.from(onChainKem.key.publicKey).toString('hex')}`.toLowerCase() === `0x${Buffer.from(kemKeys.mlkemPublicKey).toString('hex')}`.toLowerCase());
    if (!kemMatches) {
      const msg = pqcMsg.registerKemKey({ sender: keeperQor1, algorithmId: 2, publicKey: kemKeys.mlkemPublicKey });
      kemTx = await cosmosSend(signer, [msg], `astragal house-keeper-${seat} kem register`);
      log({ event: 'claim-seats-kem-registered', seat, tx: kemTx });
      for (let i = 0; i < 24; i++) {
        await sleep(5000);
        try {
          const k = await fetchKemKey({ rest: REST, address: keeperQor1 });
          if (k?.found && k.key && `0x${Buffer.from(k.key.publicKey).toString('hex')}`.toLowerCase() === `0x${Buffer.from(kemKeys.mlkemPublicKey).toString('hex')}`.toLowerCase()) break;
        } catch {
          // not visible yet
        }
        if (i === 23) throw new Error('KEM key not visible after 2 min');
      }
    }
    const kemCheck = await fetchKemKey({ rest: REST, address: keeperQor1 });
    if (!kemCheck?.found || !kemCheck.key) throw new Error(`seat ${seat}: KEM key not found on chain after register`);
    const kemHashOnChain = keccak256(`0x${Buffer.from(kemCheck.key.publicKey).toString('hex')}`);
    if (kemHashOnChain.toLowerCase() !== kemHash.toLowerCase()) throw new Error(`seat ${seat}: on-chain KEM hash != local hash`);
    log({ event: 'claim-seats-kem-verified', seat, kemKeyHash: kemHash });

    // ---- 5. Claim the seat (deployer pays the 1 QOR bond; keeper signs).
    const already = await publicClient.readContract({ address: REGISTRY, abi: regAbi, functionName: 'seatInfo', args: [seat] });
    let claimTx = null;
    if (already[0].toLowerCase() === '0x0000000000000000000000000000000000000000') {
      const deadline = BigInt(Number(await publicClient.getBlockNumber()) + 1000);
      const digest = await publicClient.readContract({ address: REGISTRY, abi: regAbi, functionName: 'digestSeatClaim', args: [seat, keeperEvm, kemHash, keeperEvm, deadline] });
      const msgBytes = new TextEncoder().encode(`qorechain-msg-v1|qorechain-diana|0x${digest.slice(2).toLowerCase()}`);
      const sig = ml_dsa87.sign(msgBytes, unified.pqc.secretKey, { extraEntropy: false });
      claimTx = await deployerWallet.writeContract({
        address: REGISTRY, abi: regAbi, functionName: 'claimSeat',
        args: [seat, keeperEvm, kemHash, keeperEvm, deadline, `0x${Buffer.from(sig).toString('hex')}`],
        account: deployer, value: KEEPER_BOND, gas: 2000000n, gasPrice, type: 'legacy',
      });
      const cr = await publicClient.waitForTransactionReceipt({ hash: claimTx });
      if (cr.status !== 'success') throw new Error(`claimSeat reverted: ${claimTx}`);
      deployerGas += cr.gasUsed * cr.effectiveGasPrice;
      log({ event: 'claim-seats-claimed', seat, tx: claimTx, block: Number(cr.blockNumber) });
    } else {
      log({ event: 'claim-seats-already', seat, keeper: already[0] });
      if (already[0].toLowerCase() !== keeperEvm.toLowerCase()) throw new Error(`seat ${seat} held by ${already[0]}, not ${keeperEvm}`);
    }
    const info = await publicClient.readContract({ address: REGISTRY, abi: regAbi, functionName: 'seatInfo', args: [seat] });
    log({ event: 'claim-seats-info', seat, keeper: info[0], kemKeyHash: info[1], refundTo: info[2], bondQor: (Number(info[3]) / 1e18).toFixed(3), activeFromEpoch: Number(info[4]), leaveEpoch: Number(info[5]), funder: info[6] });
    unified.pqc.secretKey.fill(0);
    results.push({ seat, keeper: keeperEvm, qor1: keeperQor1, kemKeyHash: kemHash, registerTx, kemTx, claimTx });
  }

  // ---- 6. Committee check: current epoch must show 4 occupied.
  const head = await publicClient.getBlockNumber();
  const epoch = await publicClient.readContract({ address: REGISTRY, abi: regAbi, functionName: 'epochOf', args: [head] });
  const occupied = await publicClient.readContract({ address: REGISTRY, abi: regAbi, functionName: 'occupiedCount', args: [epoch] });
  log({ event: 'claim-seats-committee', head: Number(head), epoch: Number(epoch), occupied: Number(occupied) });
  if (Number(occupied) < 4) throw new Error(`only ${occupied} seats occupied, need 4`);

  const spendPath = join(ROOT, 'ops', 'spend.json');
  const spend = JSON.parse(await readFile(spendPath, 'utf8'));
  spend.entries.push({
    probe: 'P6-claim-seats',
    purpose: 'house-keepers-1-4-claim-live-seats',
    seats: results.map((r) => ({ seat: r.seat, keeper: r.keeper, claimTx: r.claimTx, kemTx: r.kemTx, registerTx: r.registerTx })),
    costQor: parseFloat((Number(deployerGas) / 1e18).toFixed(9)),
    note: 'Gas only. Bond principal 4x1 QOR is LOCKED in the registry (refundable on leave), not spent; keeper funding 0.5 QOR each is a transfer to TEAM accounts, not spend.',
    at: new Date().toISOString(),
  });
  spend.totalDrawnQor = Math.round((parseFloat(spend.totalDrawnQor) + parseFloat(spend.entries[spend.entries.length - 1].costQor)) * 1e12) / 1e12;
  await writeFile(spendPath, `${JSON.stringify(spend, null, 2)}\n`);
  log({ event: 'claim-seats-spend', totalDrawnQor: spend.totalDrawnQor, capQor: spend.spendCapQor });
  await writeFile(join(ROOT, 'ops', 'seats-claimed.json'), `${JSON.stringify({ env: 'live', registry: REGISTRY, epoch: Number(epoch), occupied: Number(occupied), seats: results }, null, 2)}\n`);
  log({ event: 'claim-seats-DONE', seats: results.map((r) => r.seat) });
}

main().catch((e) => {
  console.error(e.stack ?? e.message);
  process.exit(1);
});
