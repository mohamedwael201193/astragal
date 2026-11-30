// EVM window keeper (Spec 6.3). Keeps the house keepers' and the anchor's EVM
// authorisation windows alive so a round cannot fail because a sender's window
// expired. Scope: k1, k2, k3, k4 and the anchor — the accounts whose keys are in
// KEEPER_SECRETS_JSON. It does NOT cover the relayer: the API holds the
// relayer's classical key only, and a window open is a hybrid-signed cosmos tx,
// so that window is renewed from outside the service (see docs/KNOWN_ISSUES.md,
// "The relayer's own window is renewed by hand").
//
// Measured 2026-11-30: all four keeper windows expired at block 11012490-11012494
// (their last live block was ~06:22Z) and round 21 Failed because every ack was
// rejected at the chain: "the EVM authorisation window for qor1… does not admit
// this transaction … EVM authorisation window exhausted", surfaced to viem as
// JSON-RPC -32602 ("Missing or invalid parameters"). Nothing renewed them, and
// the keeper's own log line cut the error at 200 chars so the cause was hidden.
//
// Signing note (the part that is easy to get wrong): the PQ key these accounts
// registered on chain is mldsa87.keygen(pqcSecret). The key that
// unifiedAccountFromSeed() derives from the same pqcSecret is a DIFFERENT,
// shake256-derived keypair, and a hybrid-signed cosmos tx built from it is
// rejected with "hybrid PQC signature verification failed" — measured against
// keeper 1's own registered key on 2026-11-30. pickSigner() therefore reads the
// registered public key and signs with whichever candidate matches it.
//
// Secrets are read in process memory only and never logged. Diana testnet only.
import {
  EthNativeSigner,
  calculateFee,
  fetchEvmWindow,
  generatePqcKeypair,
  hexToBech32,
  openEvmWindowMsg,
  recommendedGasPriceUqor,
  unifiedAccountFromSeed,
} from '@qorechain/sdk';

export const REST = process.env.REST_URL ?? 'https://api-testnet.qore.host';
export const CHAIN_ID = process.env.CHAIN_ID ?? 'qorechain-diana';

const hexToBytes = (s) => Uint8Array.from(Buffer.from(String(s).replace(/^0x/, ''), 'hex'));

async function fetchJson(url, init, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(url, init);
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}: ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

/** Minimal EthBroadcaster over the LCD broadcast endpoint (BROADCAST_MODE_SYNC). */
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

/**
 * The PQ public key this account registered on chain. Distinguishes a failed
 * lookup from an account that simply has none: reporting a network error as
 * "no PQ key registered" would send the reader down the wrong path.
 * Returns { ok: true, key } | { ok: false, reason: 'fetch' | 'not-found', detail? }.
 */
export async function registeredPqcPublicKey(qor1Addr, rest = REST, fetchImpl) {
  try {
    const j = await fetchJson(`${rest}/qorechain/pqc/v1/account/${encodeURIComponent(qor1Addr)}`, undefined, fetchImpl);
    const b64 = j?.account?.public_key ?? j?.public_key;
    if (!b64) return { ok: false, reason: 'not-found' };
    return { ok: true, key: Uint8Array.from(Buffer.from(b64, 'base64')) };
  } catch (err) {
    return { ok: false, reason: 'fetch', detail: String(err?.message ?? err).slice(0, 160) };
  }
}

/**
 * Build a signer for a keeper secret whose hybrid signature the chain accepts.
 * Returns { account, matched, qor1 }. `matched` names which PQ candidate the
 * chain has registered: "keygen" (mldsa87.keygen(pqcSecret)) or "unified"
 * (the shake256-derived keypair inside unifiedAccountFromSeed).
 */
export async function pickSigner(secrets, rest = REST, fetchImpl) {
  const secp = hexToBytes(secrets.secp);
  const pqcSeed = hexToBytes(secrets.pqcSecret);
  const unified = unifiedAccountFromSeed(secp, { pqcSecret: pqcSeed });
  const qor1 = hexToBech32(unified.evm, 'qor');
  const onchain = await registeredPqcPublicKey(qor1, rest, fetchImpl);
  if (!onchain.ok && onchain.reason === 'fetch') {
    throw new Error(`PQ key lookup for ${qor1} failed (${onchain.detail ?? 'network error'}); not signing until the registered key is readable`);
  }
  if (!onchain.ok) throw new Error(`${qor1} has no PQ key registered on chain; hybrid signing cannot pass the ante handler`);
  const registered = onchain.key;
  const keygen = generatePqcKeypair(pqcSeed);
  const same = (a) => a && Buffer.from(a).equals(Buffer.from(registered));
  if (same(keygen.publicKey)) {
    return { account: { ...unified, pqc: { secretKey: keygen.secretKey, publicKey: keygen.publicKey } }, matched: 'keygen', qor1 };
  }
  if (same(unified.pqc?.publicKey)) return { account: unified, matched: 'unified', qor1 };
  throw new Error(`${qor1} registered a PQ key that neither candidate reproduces; refusing to sign`);
}

/** Current window state for a qor1 address (never throws). */
export async function windowStatus(qor1Addr, rest = REST) {
  try {
    const w = (await fetchEvmWindow({ rest, address: qor1Addr })) ?? null;
    if (!w || w.found === false) return { live: false, reason: 'no window', remainingBlocks: 0, remainingTxs: 0 };
    return {
      live: Boolean(w.live),
      remainingBlocks: Number(w.remaining_blocks ?? w.remainingBlocks ?? 0),
      remainingTxs: Number(w.remaining_txs ?? w.remainingTxs ?? 0),
      expiryHeight: Number(w.expiry_height ?? w.expiryHeight ?? 0),
      allowedTargets: w.allowed_targets ?? w.allowedTargets ?? [],
    };
  } catch (err) {
    return { live: false, reason: `window read failed: ${String(err?.message ?? err).slice(0, 120)}`, remainingBlocks: 0, remainingTxs: 0 };
  }
}

/** Pure: renew when the window is dead, short on blocks, or short on txs. */
export function shouldRenew(status, { belowBlocks = 3000, belowTxs = 40 } = {}) {
  if (!status?.live) return true;
  if (Number(status.remainingBlocks) < belowBlocks) return true;
  if (Number(status.remainingTxs) < belowTxs) return true;
  return false;
}

/**
 * Open (or replace) an account's EVM window. `allowedTargets` is the full list
 * the account may call; a partial list is a silent trap (Spec 6.3 refuses
 * creation for relayer windows, and an unlisted target is rejected at broadcast).
 */
export async function renewWindow({ secrets, rest = REST, blocks = 17280, maxTxs = 200, maxValueUqor = '2000000000000000000', allowedTargets }) {
  const { account, matched, qor1 } = await pickSigner(secrets, rest);
  const auth = await fetchJson(`${rest}/cosmos/auth/v1beta1/accounts/${encodeURIComponent(qor1)}`);
  const acct = auth.account ?? {};
  const accountNumber = BigInt(acct.account_number ?? '0');
  const sequence = BigInt(acct.sequence ?? '0');
  const gasPrice = await recommendedGasPriceUqor({ rest });
  const fee = calculateFee(1_000_000, `${gasPrice}uqor`);
  const signer = new EthNativeSigner(account, { rest });
  const msg = openEvmWindowMsg({
    sender: qor1,
    blocks,
    maxTxs,
    maxValue: String(maxValueUqor),
    ...(allowedTargets ? { allowedTargets } : {}),
  });
  const res = await signer.signAndBroadcast(restBroadcaster(rest), {
    chainId: CHAIN_ID,
    messages: [msg],
    fee,
    accountNumber,
    sequence,
    memo: 'astragal window keeper',
  });
  account.pqc.secretKey.fill(0);
  if (res.code !== 0) throw new Error(`MsgOpenEVMWindow failed code=${res.code}: ${String(res.rawLog ?? '').slice(0, 300)}`);
  return { qor1, matched, txHash: res.transactionHash, code: res.code, height: res.height };
}

/**
 * Renew one account if its window needs it. Returns a decision record that is
 * safe to log (no secrets, no key material).
 */
export async function renewIfNeeded(name, secrets, opts = {}) {
  const rest = opts.rest ?? REST;
  const { qor1 } = await pickSigner(secrets, rest);
  const status = await windowStatus(qor1, rest);
  if (!shouldRenew(status, opts)) return { name, qor1, renewed: false, status };
  const out = await renewWindow({ ...opts, secrets, rest });
  return { name, qor1, renewed: true, status, ...out };
}

/**
 * Periodic keeper. `secretsByName` is {k1..k4, anchor}; `log` is a JSON-line
 * logger. Each account is attempted independently: one failure never blocks the
 * others, and a failed attempt is retried on the next tick.
 *
 * The open-round guard is bounded on purpose. A renewal must not land in the
 * middle of a round: it spends that account's cosmos sequence and gas while the
 * keepers are sending. But a round can stay Open through reconEnd, and an
 * unreadable round state must not starve the windows until every sender is dead.
 * So a deferral lasts at most `deferCap` consecutive ticks (default 6, i.e. 30
 * minutes at the 300 s cadence); after that the renewal goes ahead and logs
 * `renewing-after-defer-cap`. An error from `roundIsOpen` is never read as "no
 * round is open" — it counts as a deferral, and the message is logged.
 */
export function startWindowKeeper(secretsByName, { log, everyMs = 300_000, roundIsOpen, renew = renewIfNeeded, deferCap = 6, ...opts } = {}) {
  const names = Object.keys(secretsByName ?? {});
  const say = log ?? ((o) => console.log(JSON.stringify(o)));
  if (names.length === 0) { say({ service: 'astragal-window-keeper', event: 'disabled', reason: 'no secrets' }); return null; }
  let busy = false;
  let defers = 0; // consecutive ticks held back by an open (or unreadable) round
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      let state = 'closed';
      let why = null;
      if (roundIsOpen) {
        try { state = (await roundIsOpen()) ? 'open' : 'closed'; }
        catch (err) { state = 'unknown'; why = String(err?.message ?? err).slice(0, 120); }
      }
      if (state !== 'closed') {
        defers += 1;
        const reason = state === 'open' ? 'a round is open' : 'round state unreadable';
        if (defers <= deferCap) {
          say({ service: 'astragal-window-keeper', event: state === 'open' ? 'deferred' : 'deferred-unreadable', reason, defers, deferCap, ...(why ? { msg: why } : {}) });
          return;
        }
        say({ service: 'astragal-window-keeper', event: 'renewing-after-defer-cap', reason, defers, deferCap, ...(why ? { msg: why } : {}) });
      }
      defers = 0;
      for (const name of names) {
        try {
          const r = await renew(name, secretsByName[name], opts);
          say({ service: 'astragal-window-keeper', event: r.renewed ? 'renewed' : 'healthy', name, qor1: r.qor1, txHash: r.txHash, remainingBlocks: r.status?.remainingBlocks, remainingTxs: r.status?.remainingTxs, expiryHeight: r.status?.expiryHeight });
        } catch (err) {
          say({ service: 'astragal-window-keeper', event: 'renew-error', name, msg: String(err?.message ?? err).slice(0, 200) });
        }
      }
    } finally {
      busy = false;
    }
  };
  say({ service: 'astragal-window-keeper', event: 'started', accounts: names, everyMs, deferCap });
  tick();
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  return timer;
}
