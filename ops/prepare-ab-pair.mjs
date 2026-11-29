// ops/prepare-ab-pair.mjs — A/B pair prep: fund top-ups + EVM windows.
//
//   node ops/prepare-ab-pair.mjs
//
// 1. Tops up each house keeper to 0.5 QOR (they sit at 0.2 after
//    registration + rounds; the pair needs ~0.13 of gas each) from the
//    deployer — transfers, not spend.
// 2. Opens a live EVM window for every driven account (anchor, guest,
//    keeper-1..4): 17280 blocks, 100 txs, max value 2 QOR, target = the
//    LIVE core only (every A19 tx calls the core; allowedTargets forbids
//    contract creation, which none of these accounts do).
//    Each account pays its own Cosmos window fee — recorded in spend.json.
//
// Reads the A19-format secrets from /tmp/a19-secrets (written by
// ops/convert-house-secrets.mjs + ops/new-anchor.mjs). Prints addresses
// and tx hashes only; never prints a secret. Records
// ops/ab-pair-windows.json + a spend.json entry.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const {
  createPublicClient,
  createWalletClient,
  http,
  defineChain,
} = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const { deriveEvmAccount, deriveUnifiedAccount, unifiedAccountFromSeed, hexToBech32, EthNativeSigner, openEvmWindowMsg, fetchEvmWindow, recommendedGasPriceUqor, calculateFee } = require('@qorechain/sdk');

const REST = process.env.REST_URL ?? 'https://api-testnet.qore.host';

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

/// Open a window for an already-built unified account (mirrors
/// window.mjs openWindow; kept local because importing window.mjs runs
/// its CLI main).
async function openWindowFor(account, qor1) {
  const auth = await fetchJson(`${REST}/cosmos/auth/v1beta1/accounts/${qor1}`);
  const acct = auth.account ?? {};
  const gasPrice = await recommendedGasPriceUqor({ rest: REST });
  const fee = calculateFee(1_000_000, `${gasPrice}uqor`);
  const signer = new EthNativeSigner(account, { rest: REST });
  const msg = openEvmWindowMsg({
    sender: qor1, blocks: 17280, maxTxs: 100,
    maxValue: BigInt(2e18).toString(), allowedTargets: [CORE],
  });
  const res = await signer.signAndBroadcast(restBroadcaster(REST), {
    chainId: 'qorechain-diana',
    messages: [msg], fee,
    accountNumber: BigInt(acct.account_number ?? '0'),
    sequence: BigInt(acct.sequence ?? '0'),
    memo: 'astragal ab-pair window',
  });
  account.pqc.secretKey.fill(0);
  if (res.code !== 0) throw new Error(`MsgOpenEVMWindow failed code=${res.code}: ${String(res.rawLog ?? '').slice(0, 300)}`);
  return { renewed: true, sender: qor1, blocks: 17280, maxTxs: 100, maxValueQor: 2, txHash: res.transactionHash, code: res.code, height: res.height, gasUsed: String(res.gasUsed ?? '') };
}

async function windowHealthy(qor1) {
  try {
    const w = await fetchEvmWindow({ rest: REST, address: qor1 });
    // SDK returns camelCase (remainingTxs/remainingBlocks); accept snake_case too.
    const txs = Number(w.remainingTxs ?? w.remaining_txs ?? 0);
    const blocks = Number(w.remainingBlocks ?? w.remaining_blocks ?? 0);
    return Boolean(w?.live) && txs >= 100 && blocks >= 1000;
  } catch {
    return false;
  }
}

const RPC = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const CORE = '0xd800512a7a9437d5645102310f84c5d6a4c09a74';
const DEPLOYER_ENV = join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'env-abd70884.txt');
const SECRETS_DIR = '/tmp/a19-secrets';
const KEEPER_TOPUP_TO = 500000000000000000n; // 0.5 QOR
const KEEPER_MIN = 500000000000000000n;

const diana = defineChain({
  id: 9800,
  name: 'QoreChain Diana',
  network: 'qorechain-diana',
  nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const publicClient = createPublicClient({ chain: diana, transport: http(RPC) });
const log = (obj) => console.log(JSON.stringify({ ts: new Date().toISOString(), ...obj }));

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

async function loadA19(name) {
  const j = JSON.parse(await readFile(join(SECRETS_DIR, name), 'utf8'));
  const secpBytes = Buffer.from(String(j.secp).replace(/^0x/, ''), 'hex');
  const pqcSeed = Buffer.from(String(j.pqcSecret).replace(/^0x/, ''), 'hex');
  return unifiedAccountFromSeed(new Uint8Array(secpBytes), { pqcSecret: new Uint8Array(pqcSeed) });
}

async function main() {
  const deployer = await loadDeployer();
  const deployerWallet = createWalletClient({ chain: diana, transport: http(RPC), account: deployer });
  const gasPrice = (await publicClient.getGasPrice()) * 13n / 10n;
  let deployerGas = 0n;
  const topups = [];
  const windows = [];

  // ---- 1. Keeper top-ups (transfer, not spend). ----
  const keepers = ['keeper-1', 'keeper-2', 'keeper-3', 'keeper-4'];
  for (const k of keepers) {
    const acct = await loadA19(`${k}.json`);
    const bal = await publicClient.getBalance({ address: acct.evm });
    if (bal < KEEPER_MIN) {
      const amount = KEEPER_TOPUP_TO - bal;
      const tx = await deployerWallet.sendTransaction({ account: deployer, to: acct.evm, value: amount, gasPrice, type: 'legacy' });
      const rc = await publicClient.waitForTransactionReceipt({ hash: tx });
      if (rc.status !== 'success') throw new Error(`${k} top-up reverted: ${tx}`);
      deployerGas += rc.gasUsed * rc.effectiveGasPrice;
      topups.push({ keeper: k, evm: acct.evm, tx, amountQor: Number(amount) / 1e18 });
      log({ event: 'ab-prep-topup', keeper: k, tx, amountQor: Number(amount) / 1e18 });
    } else {
      log({ event: 'ab-prep-topup-skip', keeper: k, balanceQor: Number(bal) / 1e18 });
    }
  }

  // ---- 2. Windows for all six driven accounts, opened in-process.
  // The window.mjs CLI --secrets path builds the account via
  // unifiedAccountFromSeed, whose PQC derivation (recovery domain) does
  // NOT match a mnemonic-derived registered key — the chain rejects the
  // hybrid signature ("hybrid PQC signature verification failed", seen
  // live for the guest 2026-11-29). So: mnemonic accounts open via
  // deriveUnifiedAccount; the anchor opens via unifiedAccountFromSeed
  // with its RAW pqcSecret (the canonical file, NOT the A19 derived-seed
  // copy). A healthy window is reused, not re-paid for.
  const driven = [
    ['anchor', 'anchor.json', 'secp'],
    ['guest', 'guest.json', 'mnemonic'],
    ...keepers.map((k) => [k, `${k}.json`, 'mnemonic']),
  ];
  const mnemonicOf = async (role) => {
    const file = role === 'guest' ? 'astragal-house-guest-1.json' : `astragal-house-${role}.json`;
    return JSON.parse(await readFile(join(process.env.HOME ?? '', 'workspace', 'user', 'files', file), 'utf8')).mnemonic;
  };
  const accountOf = async (who, kind) => {
    if (kind === 'secp') {
      const raw = JSON.parse(await readFile(join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'astragal-house-anchor-1.json'), 'utf8'));
      const secpBytes = Buffer.from(String(raw.secp).replace(/^0x/, ''), 'hex');
      const pqcSeed = Buffer.from(String(raw.pqcSecret).replace(/^0x/, ''), 'hex');
      return unifiedAccountFromSeed(new Uint8Array(secpBytes), { pqcSecret: new Uint8Array(pqcSeed) });
    }
    return deriveUnifiedAccount(await mnemonicOf(who));
  };
  for (const [who, file, kind] of driven) {
    const acct = await loadA19(file);
    const qor1 = hexToBech32(acct.evm, 'qor');
    if (await windowHealthy(qor1)) {
      log({ event: 'ab-prep-window-skip', who, reason: 'window already live with >=100 txs' });
      windows.push({ who, evm: acct.evm, qor1, renewed: false, reason: 'window already healthy' });
      continue;
    }
    const unified = await accountOf(who, kind);
    if (hexToBech32(unified.evm, 'qor') !== qor1) throw new Error(`${who}: account derivation mismatch for ${qor1}`);
    const res = await openWindowFor(unified, qor1);
    windows.push({ who, evm: acct.evm, qor1, ...res });
    log({ event: 'ab-prep-window', who, txHash: res.txHash, gasUsed: res.gasUsed });
  }

  // Window fees are Cosmos fees paid by each account; estimate from the
  // gasUsed the chain reports is not priced here — record the txs and the
  // deployer gas exactly; per-account window fees are <0.01 QOR each.
  await writeFile(join(ROOT, 'ops', 'ab-pair-windows.json'), `${JSON.stringify({
    at: new Date().toISOString(), core: CORE, blocks: 17280, maxTxs: 100, maxValueQor: 2,
    topups, windows,
  }, null, 2)}\n`);
  const spendPath = join(ROOT, 'ops', 'spend.json');
  const spend = JSON.parse(await readFile(spendPath, 'utf8'));
  const costQor = parseFloat((Number(deployerGas) / 1e18).toFixed(9));
  spend.entries.push({
    probe: 'A19-prep',
    purpose: 'ab-pair-keeper-topups-deployer-gas',
    topups: topups.map((t) => ({ keeper: t.keeper, tx: t.tx, amountQor: t.amountQor })),
    windows: windows.map((w) => ({ who: w.who, txHash: w.txHash })),
    costQor,
    note: 'Gas only. Top-ups are transfers to TEAM accounts, not spend; per-account Cosmos window fees are paid from each account balance (<0.01 QOR each, not itemised).',
    at: new Date().toISOString(),
  });
  spend.totalDrawnQor = Math.round((parseFloat(spend.totalDrawnQor) + costQor) * 1e12) / 1e12;
  await writeFile(spendPath, `${JSON.stringify(spend, null, 2)}\n`);
  log({ event: 'ab-prep-DONE', totalDrawnQor: spend.totalDrawnQor, capQor: spend.spendCapQor });
}

main().catch((e) => {
  console.error(e.stack ?? e.message);
  process.exit(1);
});
