// EVM window open / renewal (Spec 6.3, P2). Wired 2026-11-29 (the reviewer C-3):
// the stub refused with "wire in Phase 4"; the SDK is installed now, so this
// opens a real window via EthNativeSigner + openEvmWindowMsg (hybrid-signed).
//
//   node ops/window.mjs --sender qor1… --env <mnemonic file> [--blocks 17280] [--txs 10] [--max-value-qor 2] [--force]
//   node ops/window.mjs --sender qor1… --secrets <{secp,pqcSecret} file> [--blocks 17280] [--txs 500] [--max-value-qor 20] [--targets 0x…,0x…]
//   node ops/window.mjs --check --sender qor1…
// --secrets is the RELAYER path (secp-derived account, unified.pqc must be
// the REGISTERED key); --env is the mnemonic path (deployer).
//
// The seed is read in-process only (never printed); keys live in memory and
// are zeroed afterwards. Opening a window advances the account's EVM nonce —
// always read the nonce AFTER the window opens (viem does this per send).
//
// SCOPE RULES (chain v3.2.3+): setting `allowedTargets` REFUSES contract
// creation, and `nativeOnly` refuses everything but plain transfers. A
// DEPLOYER window must therefore omit both (broad window). A relayer window
// (never creates contracts) should set allowedTargets to the contract list.
// The old WINDOW_TARGETS list below is that relayer list, kept for reference.
//
// ADDRESS BUG (2026-11-29): the hand-rolled `toQor1` in keeper/lib/chain.mjs
// (and my first copy of it here) computes an INVALID bech32 checksum — its
// hrp expansion omits the low parts, so every qor1 it produced ended in a
// wrong checksum (e.g. ...avvznpc instead of ...a6frcus) and the chain
// rejected it ("decoding bech32 failed"). This file now uses the SDK's
// hexToBech32 (verified: auth record 200, sequence 90, account 16062).
// keeper/lib/chain.mjs still carries the bug — flagged to the coordinator.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const {
  EthNativeSigner,
  deriveUnifiedAccount,
  unifiedAccountFromSeed,
  openEvmWindowMsg,
  fetchEvmWindow,
  hexToBech32,
  recommendedGasPriceUqor,
  calculateFee,
} = require('@qorechain/sdk');

const REST = process.env.REST_URL ?? 'https://api-testnet.qore.host';
const CHAIN_ID = process.env.CHAIN_ID ?? 'qorechain-diana';

const args = process.argv.slice(2);
const flag = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : null;
};
const has = (n) => args.includes(n);

// Full target list for a RELAYER window (up to 16, Spec 6.3). A relayer
// renewal MUST pass the full list — never a partial one. Filled from env;
// empty entries dropped. NOT used for deployer windows (creation refused
// when allowedTargets is set).
export const WINDOW_TARGETS = [
  process.env.ASTRAGAL_LIVE,
  process.env.REGISTRY_LIVE,
  process.env.ASTRAGAL_LAB,
  process.env.REGISTRY_LAB,
  process.env.RAFFLE_LIVE,
  process.env.RAFFLE_LAB,
  process.env.DICE_LIVE,
  process.env.DICE_LAB,
  process.env.ROUTER_LIVE,
  process.env.ROUTER_LAB,
  process.env.DRANDMIX_LIVE,
  process.env.SPONSOR_CONTRACT,
].filter(Boolean);

export async function currentWindow(qor1Addr) {
  let last;
  for (let i = 0; i < 4; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 500 * 2 ** (i - 1)));
    try {
      const w = await fetchEvmWindow({ rest: REST, address: qor1Addr });
      return w ?? null;
    } catch (e) { last = e; }
  }
  console.error(JSON.stringify({ warning: `window read failed after 4 tries: ${String(last?.message ?? last).slice(0, 160)}` }));
  return null;
}

const sameTargets = (a = [], b = []) => {
  const x = new Set(a.map((t) => String(t).toLowerCase()));
  const y = new Set(b.map((t) => String(t).toLowerCase()));
  return x.size === y.size && [...x].every((t) => y.has(t));
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Retries network errors, HTTP 429 and 5xx with backoff (0.5, 1, 2, 4 s);
// a 4xx other than 429 is a real answer and is thrown at once.
async function fetchJson(url, init, tries = 5) {
  let last;
  for (let i = 0; i < tries; i++) {
    if (i > 0) await sleep(500 * 2 ** (i - 1));
    let res;
    try {
      res = await fetch(url, init);
    } catch (e) {
      last = new Error(`network error on ${url.replace(/\?.*$/, '')}: ${String(e?.cause?.code ?? e?.message ?? e)}`);
      continue;
    }
    const j = await res.json().catch(() => ({}));
    if (res.ok) return j;
    last = new Error(`HTTP ${res.status} ${url.replace(/\?.*$/, '')}: ${JSON.stringify(j).slice(0, 200)}`);
    if (res.status !== 429 && res.status < 500) throw last;
  }
  throw last;
}

/// Minimal EthBroadcaster over the LCD broadcast endpoint.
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

/// @notice Open (or replace) an EVM window for an account.
/// @param senderQor1 The account opening the window (correct bech32 qor1…).
/// @param account Ready UnifiedAccount (mnemonic- or secp-derived; its pqc
///   must be the REGISTERED key — hybrid signing needs it).
/// @param blocks How many blocks the window stays open.
/// @param maxTxs How many EVM txs it admits.
/// @param maxValueUqor Total it may spend (value + max fee of every tx).
/// @param allowedTargets Optional 0x targets (relayer only — FORBIDS creation).
/// @returns { txHash, code, height, gasUsed, gasWanted } of the MsgOpenEVMWindow tx.
export async function openWindow({ senderQor1, account, blocks, maxTxs, maxValueUqor, allowedTargets }) {
  const senderEvm = account.evm;
  const derivedQor1 = hexToBech32(senderEvm, 'qor');
  if (derivedQor1 !== senderQor1) {
    throw new Error(`account derives ${derivedQor1}, not ${senderQor1} — refusing to open for the wrong account`);
  }
  const gasPrice = await recommendedGasPriceUqor({ rest: REST });
  // SDK StdFee shape is { amount, gas } (not cosmjs gas_limit / gasLimit).
  const fee = calculateFee(1_000_000, `${gasPrice}uqor`);
  const signer = new EthNativeSigner(account, { rest: REST });
  const msg = openEvmWindowMsg({
    sender: senderQor1,
    blocks,
    maxTxs,
    maxValue: maxValueUqor,
    ...(allowedTargets ? { allowedTargets } : {}),
  });
  // The relayer account also sends from the API, so its cosmos sequence can
  // move between our read and our broadcast ("account sequence mismatch").
  // Re-read the sequence and retry, up to 5 times with backoff.
  let res;
  for (let attempt = 1; ; attempt++) {
    const auth = await fetchJson(`${REST}/cosmos/auth/v1beta1/accounts/${senderQor1}`);
    const acct = auth.account ?? {};
    const accountNumber = BigInt(acct.account_number ?? '0');
    const sequence = BigInt(acct.sequence ?? '0');
    try {
      res = await signer.signAndBroadcast(restBroadcaster(REST), {
        chainId: CHAIN_ID,
        messages: [msg],
        fee,
        accountNumber,
        sequence,
        memo: 'astragal window',
      });
    } catch (e) {
      res = { code: -1, rawLog: String(e?.message ?? e) };
    }
    const seqRace = /sequence mismatch|incorrect account sequence/i.test(String(res.rawLog ?? ''));
    const transient = res.code === -1 && /HTTP 5\d\d|HTTP 429|network error|timeout/i.test(String(res.rawLog ?? ''));
    if ((seqRace || transient) && attempt < 5) {
      console.error(JSON.stringify({ retry: attempt, reason: seqRace ? 'account sequence moved (the API sent a tx meanwhile)' : 'transient REST error', sequence: String(sequence) }));
      await sleep(2000 * attempt);
      continue;
    }
    break;
  }
  account.pqc.secretKey.fill(0);
  if (res.code !== 0) throw new Error(`MsgOpenEVMWindow failed code=${res.code}: ${String(res.rawLog ?? '').slice(0, 300)}`);
  return { txHash: res.transactionHash, code: res.code, height: res.height, gasUsed: String(res.gasUsed ?? ''), gasWanted: String(res.gasWanted ?? '') };
}

async function main() {
  if (has('--check')) {
    const sender = flag('--sender') ?? process.env.RELAYER_QOR1;
    if (!sender) throw new Error('set --sender qor1… (or RELAYER_QOR1)');
    const w = await currentWindow(sender);
    console.log(JSON.stringify({ sender, window: w }, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
    return;
  }
  const sender = flag('--sender') ?? process.env.RELAYER_QOR1;
  if (!sender) throw new Error('set --sender qor1… (or RELAYER_QOR1)');
  const secretsPath = flag('--secrets') ?? process.env.RELAYER_SECRETS ?? null;
  const envPath =
    flag('--env') ?? join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'env-abd70884.txt');
  const blocks = Number(flag('--blocks') ?? 17280);
  const maxTxs = Number(flag('--txs') ?? 10);
  const maxValueQor = Number(flag('--max-value-qor') ?? 2);
  const maxValueUqor = BigInt(Math.round(maxValueQor * 1e18)).toString();
  const force = has('--force');
  const ifBelow = flag('--if-below') ? Number(flag('--if-below')) : null;
  const targets = flag('--targets');
  let allowedTargets = targets ? targets.split(',').map((t) => t.trim()).filter(Boolean) : undefined;
  // --relayer-targets: the full relayer list from env (WINDOW_TARGETS above).
  // The live core must be in it, or every relay would be refused.
  if (has('--relayer-targets')) {
    if (!process.env.ASTRAGAL_LIVE) throw new Error('--relayer-targets needs ASTRAGAL_LIVE (and the other *_LIVE / *_LAB vars) in the environment');
    allowedTargets = [...new Set(WINDOW_TARGETS.map((t) => t.toLowerCase()))];
  }
  if (allowedTargets) {
    const bad = allowedTargets.filter((t) => !/^0x[0-9a-fA-F]{40}$/.test(t));
    if (bad.length) throw new Error(`not a 0x address in the target list: ${bad.join(', ')}`);
    if (allowedTargets.length > 16) throw new Error(`${allowedTargets.length} targets, the chain admits at most 16`);
  }
  if (!force && ifBelow !== null) {
    const w = await currentWindow(sender);
    const remaining = Number(w?.remaining_blocks ?? 0);
    const remainingTxs = Number(w?.remaining_txs ?? 0);
    const current = w?.allowed_targets ?? w?.allowedTargets ?? [];
    const drift = allowedTargets && !sameTargets(current, allowedTargets);
    if (drift) console.error(JSON.stringify({ note: 'window target list differs from the configured list; renewing', current: current.length, wanted: allowedTargets.length }));
    if (w?.live && remaining >= ifBelow && remainingTxs >= 100 && !drift) {
      console.log(JSON.stringify({ renewed: false, reason: 'window still healthy', remainingBlocks: remaining, remainingTxs }));
      return;
    }
  }
  // Secp-derived account (relayer): --secrets <file> with {secp, pqcSecret}.
  // The pqcSecret MUST be the one whose unified.pqc is REGISTERED on chain
  // (keeper register) — otherwise hybrid signing fails at the ante handler.
  // Secrets are read in-process only, never printed; pqc secretKey zeroed
  // by openWindow after broadcast.
  let account;
  if (secretsPath) {
    const secrets = JSON.parse(await readFile(secretsPath, 'utf8'));
    const secpBytes = Buffer.from(String(secrets.secp).replace(/^0x/, ''), 'hex');
    const pqcSeed = Buffer.from(String(secrets.pqcSecret).replace(/^0x/, ''), 'hex');
    account = unifiedAccountFromSeed(new Uint8Array(secpBytes), { pqcSecret: new Uint8Array(pqcSeed) });
  } else {
    const raw = await readFile(envPath, 'utf8');
    const line = raw
      .split('\n')
      .map((l) => l.replace(/\r$/, ''))
      .find((l) => l.startsWith('seed='));
    if (!line) throw new Error(`no seed= line in ${envPath}`);
    const mnemonic = line.slice('seed='.length).trim();
    account = await deriveUnifiedAccount(mnemonic);
  }
  const res = await openWindow({ senderQor1: sender, account, blocks, maxTxs, maxValueUqor, allowedTargets });
  console.log(JSON.stringify({ renewed: true, sender, blocks, maxTxs, maxValueQor, allowedTargets: allowedTargets ?? [], ...res }));
}
main().catch((e) => {
  console.error(JSON.stringify({ error: String(e?.message ?? e).slice(0, 400) }));
  process.exit(1);
});
