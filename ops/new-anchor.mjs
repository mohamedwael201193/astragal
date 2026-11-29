// ops/new-anchor.mjs — A/B pair prep: create the HOUSE ANCHOR account.
//
// No house anchor exists yet (ops/accounts.json note) and the A19 runner
// needs one to open rounds. This creates a fresh account DIRECTLY in the
// {secp, pqcSecret, kemSeed} format the keeper daemons and the A19 runner
// read (same shape as keeper.mjs gen-secrets), saves it mode-600 to
// ~/workspace/user/files/astragal-house-anchor-1.json (NEVER committed or
// printed), funds it 1.5 QOR from the deployer (transfer, not spend),
// registers its PQC key WITH proof of possession, and registers its
// ML-KEM-1024 key — the same steps claim-seats.mjs runs for keepers,
// minus the seat claim (anchors hold no seat).
//
//   node ops/new-anchor.mjs [--fund-qor 1.5]
//
// Verifies at the end: keyStatus registered/algoId 1/pkLen 2592/PoP true
// and fetchKemKey matches the local KEM hash. Records
// ops/anchor-created.json (addresses + txs, NO secrets) and a gas-only
// spend.json entry. Also drops the A19-format copy at
// /tmp/a19-secrets/anchor.json (mode 600) for the pair run.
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
  encodeFunctionData,
  decodeAbiParameters,
  defineChain,
} = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const {
  deriveEvmAccount,
  unifiedAccountFromSeed,
  hexToBech32,
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  signProofOfPossession,
  recommendedGasPriceUqor,
  calculateFee,
  fetchKemKey,
  pqcMsg,
} = require('@qorechain/sdk');
const { sealKeysFromSeed } = requireKeeper('@qorechain/qoreseal');

const RPC = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const REST = process.env.REST_URL ?? 'https://api-testnet.qore.host';
const KEYS_PC = '0x0000000000000000000000000000000000000a02';
const DEPLOYER_ENV = join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'env-abd70884.txt');
const SECRETS_PATH = join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'astragal-house-anchor-1.json');
const SECP_ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

const diana = defineChain({
  id: 9800,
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
const fundQor = parseFloat(flag('--fund-qor') ?? '1.5');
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

function freshTriple() {
  for (;;) {
    const secpBytes = randomBytes(32);
    const n = BigInt(`0x${secpBytes.toString('hex')}`);
    if (n > 0n && n < SECP_ORDER) {
      return {
        secp: `0x${secpBytes.toString('hex')}`,
        pqcSecret: `0x${randomBytes(32).toString('hex')}`,
        kemSeed: `0x${randomBytes(32).toString('hex')}`,
      };
    }
  }
}

async function main() {
  // ---- 1. Anchor account (fresh triple, or reuse the saved one). ----
  let triple;
  try {
    const saved = JSON.parse(await readFile(SECRETS_PATH, 'utf8'));
    if (!saved.secp || !saved.pqcSecret || !saved.kemSeed) throw new Error('incomplete anchor secrets');
    triple = { secp: saved.secp, pqcSecret: saved.pqcSecret, kemSeed: saved.kemSeed };
    log({ event: 'new-anchor-reused', secrets: SECRETS_PATH });
  } catch (e) {
    if (e.code !== 'ENOENT' && !/incomplete/.test(e.message)) throw e;
    triple = freshTriple();
    await mkdir(dirname(SECRETS_PATH), { recursive: true });
    await writeFile(SECRETS_PATH, `${JSON.stringify({ role: 'house-anchor-1', note: 'Astragal house anchor — TEAM. NEVER commit, print or share this file.', ...triple }, null, 2)}\n`);
    await chmod(SECRETS_PATH, 0o600);
    log({ event: 'new-anchor-created', secrets: SECRETS_PATH });
  }
  const secpBytes = Buffer.from(triple.secp.replace(/^0x/, ''), 'hex');
  const pqcSeed = Buffer.from(triple.pqcSecret.replace(/^0x/, ''), 'hex');
  const unified = unifiedAccountFromSeed(new Uint8Array(secpBytes), { pqcSecret: new Uint8Array(pqcSeed) });
  const anchorEvm = unified.evm;
  const anchorQor1 = hexToBech32(anchorEvm, 'qor');
  log({ event: 'new-anchor-account', evm: anchorEvm, qor1: anchorQor1 });

  const deployer = await loadDeployer();
  const deployerWallet = createWalletClient({ chain: diana, transport: http(RPC), account: deployer });
  const gasPrice = (await publicClient.getGasPrice()) * 13n / 10n;
  let deployerGas = 0n;

  // ---- 2. Fund (EVM transfer; the bond + gas float for the A/B pair). ----
  let fundTx = null;
  const bal = await publicClient.getBalance({ address: anchorEvm });
  if (bal < BigInt(Math.round(fundQor * 1e18))) {
    fundTx = await deployerWallet.sendTransaction({ account: deployer, to: anchorEvm, value: BigInt(Math.round(fundQor * 1e18)), gasPrice, type: 'legacy' });
    const fr = await publicClient.waitForTransactionReceipt({ hash: fundTx });
    if (fr.status !== 'success') throw new Error(`anchor fund tx reverted: ${fundTx}`);
    deployerGas += fr.gasUsed * fr.effectiveGasPrice;
    log({ event: 'new-anchor-funded', tx: fundTx, amountQor: fundQor });
  }

  // ---- 3. Register PQC + PoP (check first: a second registration is refused AFTER charging a fee). ----
  const signer = new EthNativeSigner(unified, { rest: REST });
  const ks0 = await keyStatus(anchorEvm);
  log({ event: 'new-anchor-keystatus-before', ...{ registered: ks0.registered, algoId: ks0.algoId, pkLen: ks0.pkLen, possessionProven: ks0.possessionProven } });
  let registerTx = null;
  if (!ks0.registered || !ks0.possessionProven) {
    const proof = signProofOfPossession({ chainId: 'qorechain-diana', account: anchorQor1, keypair: unified.pqc });
    const msg = buildRegisterPqcKeyMsg(anchorQor1, { pqcKeypair: unified.pqc, proofOfPossession: proof });
    registerTx = await cosmosSend(signer, [msg], 'astragal house-anchor-1 pqc register');
    log({ event: 'new-anchor-registered', tx: registerTx });
    for (let i = 0; i < 24; i++) {
      await sleep(5000);
      const ks = await keyStatus(anchorEvm);
      if (ks.registered && ks.possessionProven) break;
      if (i === 23) throw new Error('PQC registration not visible after 2 min');
    }
  }
  const ks1 = await keyStatus(anchorEvm);
  if (!ks1.registered || ks1.algoId !== 1 || ks1.pkLen !== 2592 || !ks1.possessionProven) {
    throw new Error(`anchor key status not PoP-true: ${JSON.stringify({ registered: ks1.registered, algoId: ks1.algoId, pkLen: ks1.pkLen, possessionProven: ks1.possessionProven })}`);
  }

  // ---- 4. ML-KEM-1024 key: generate + register (hybrid-signed; needs PQC first). ----
  const kemKeys = sealKeysFromSeed(Buffer.from(triple.kemSeed.replace(/^0x/, ''), 'hex'));
  const kemHash = keccak256(`0x${Buffer.from(kemKeys.mlkemPublicKey).toString('hex')}`);
  let kemTx = null;
  let onChainKem = null;
  try {
    onChainKem = await fetchKemKey({ rest: REST, address: anchorQor1 });
  } catch {
    onChainKem = null;
  }
  const kemMatches = Boolean(onChainKem?.found && onChainKem.key && `0x${Buffer.from(onChainKem.key.publicKey).toString('hex')}`.toLowerCase() === `0x${Buffer.from(kemKeys.mlkemPublicKey).toString('hex')}`.toLowerCase());
  if (!kemMatches) {
    const msg = pqcMsg.registerKemKey({ sender: anchorQor1, algorithmId: 2, publicKey: kemKeys.mlkemPublicKey });
    kemTx = await cosmosSend(signer, [msg], 'astragal house-anchor-1 kem register');
    log({ event: 'new-anchor-kem-registered', tx: kemTx });
    for (let i = 0; i < 24; i++) {
      await sleep(5000);
      try {
        const k = await fetchKemKey({ rest: REST, address: anchorQor1 });
        if (k?.found && k.key && `0x${Buffer.from(k.key.publicKey).toString('hex')}`.toLowerCase() === `0x${Buffer.from(kemKeys.mlkemPublicKey).toString('hex')}`.toLowerCase()) break;
      } catch { /* not visible yet */ }
      if (i === 23) throw new Error('KEM key not visible after 2 min');
    }
  }
  const kemCheck = await fetchKemKey({ rest: REST, address: anchorQor1 });
  if (!kemCheck?.found || !kemCheck.key) throw new Error('anchor KEM key not found on chain after register');
  const kemHashOnChain = keccak256(`0x${Buffer.from(kemCheck.key.publicKey).toString('hex')}`);
  if (kemHashOnChain.toLowerCase() !== kemHash.toLowerCase()) throw new Error('anchor on-chain KEM hash != local hash');
  log({ event: 'new-anchor-kem-verified', kemKeyHash: kemHash });

  // ---- 5. A19 copy + evidence + spend. ----
  await mkdir('/tmp/a19-secrets', { recursive: true });
  await writeFile('/tmp/a19-secrets/anchor.json', `${JSON.stringify(triple, null, 2)}\n`, { mode: 0o600 });
  await chmod('/tmp/a19-secrets/anchor.json', 0o600);
  await writeFile(join(ROOT, 'ops', 'anchor-created.json'), `${JSON.stringify({
    env: 'live', role: 'house-anchor-1', evm: anchorEvm, qor1: anchorQor1,
    kemKeyHash: kemHash, fundTx, registerTx, kemTx,
    fundedQor: fundQor, at: new Date().toISOString(),
  }, null, 2)}\n`);
  const spendPath = join(ROOT, 'ops', 'spend.json');
  const spend = JSON.parse(await readFile(spendPath, 'utf8'));
  const costQor = parseFloat((Number(deployerGas) / 1e18).toFixed(9));
  spend.entries.push({
    probe: 'A19-anchor',
    purpose: 'house-anchor-1-create-register-kem',
    anchor: anchorEvm,
    txs: { fundTx, registerTx, kemTx },
    costQor,
    note: 'Gas only (deployer-paid fund tx). Funding 1.5 QOR is a transfer to a TEAM account, not spend; anchor bond 0.2 QOR/round is locked then refunded on settle (fault round pays 10% penalty).',
    at: new Date().toISOString(),
  });
  spend.totalDrawnQor = Math.round((parseFloat(spend.totalDrawnQor) + costQor) * 1e12) / 1e12;
  await writeFile(spendPath, `${JSON.stringify(spend, null, 2)}\n`);
  log({ event: 'new-anchor-spend', totalDrawnQor: spend.totalDrawnQor, capQor: spend.spendCapQor });
  log({ event: 'new-anchor-DONE', evm: anchorEvm, qor1: anchorQor1 });
}

main().catch((e) => {
  console.error(e.stack ?? e.message);
  process.exit(1);
});
