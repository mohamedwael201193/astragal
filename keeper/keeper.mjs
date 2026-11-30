// Keeper daemon (Spec 6.4). Commands:
//   init | register | check | claim-seat --seat N --refund 0x.. | run [--relay URL] | leave --seat N
// All commands read --secrets <file> with {secp, pqcSecret, kemSeed}; never print them.
// run loop (every 3 s; 2 s on LAB): for rounds in [commitEnd, ackEnd) not yet
// acked by my seat, fetch my EnvelopeSealed logs, decrypt AFTER commitEnd
// only (never before — honest-keeper rule, supports A2/C2), verify the
// plaintext (1, round, anchor, seat) and shareCommit, sign ackDigest
// (digest cross-checked against Astragal.digestAck; refuse on mismatch),
// submit directly (own scoped window) or POST /api/ack.
// After revealEnd: postShare for certified-unrevealed anchors I acked;
// reconstruct when >= T shares are posted. Shares are erased after settle.
import { isEntry } from './lib/ismain.mjs';
import { encodeAbiParameters, keccak256, decodeEventLog } from 'viem';
import { loadSecrets, accountFromSecrets, walletFromSecrets, publicClient, headBlock, gasPrice13, restGet, kemKeyOf, toQor1, windowOf, log, sleep, spaced, REST } from './lib/chain.mjs';
import { loadState, saveState, eraseRoundSecrets } from './lib/state.mjs';
import { openShare, kemKeyHash } from './lib/seal.mjs';
import { shouldRenew } from './window-keeper.mjs';
import { ASTRAGAL_ABI, VIEWS_ABI } from '../backend/src/abi/astragal.mjs';
import { REGISTRY_ABI } from '../backend/src/abi/others.mjs';
import { ackDigest, shareCommit, checkInterpolation, pqMessage } from '../backend/src/proto.mjs';

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
// Short-lived shared read cache: when several seats run in one process (backend worker) they share
// head, lastRound, round/timing and log reads instead of each hitting the RPC.
const _memo = new Map();
async function memo(key, ttlMs, fn) {
  const hit = _memo.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const v = await fn();
  _memo.set(key, { t: Date.now(), v });
  if (_memo.size > 200) for (const k of _memo.keys()) { _memo.delete(k); if (_memo.size <= 100) break; }
  return v;
}
const isMain = isEntry(import.meta.url);

const secretsPath = flag('--secrets') ?? process.env.KEEPER_SECRETS ?? 'keeper-secrets.json';
const apiUrl = (flag('--relay') ?? process.env.API_URL ?? '').replace(/\/$/, '');
const astragalAddr = (flag('--astragal') ?? process.env.ASTRAGAL_LIVE ?? process.env.ASTRAGAL_LAB ?? '').toLowerCase();
const registryAddr = (flag('--registry') ?? process.env.REGISTRY_LIVE ?? process.env.REGISTRY_LAB ?? '').toLowerCase();
const viewsAddr = (flag('--views') ?? process.env.VIEWS_LIVE ?? process.env.VIEWS_LAB ?? '').toLowerCase();
const statePath = flag('--state') ?? 'keeper-state.json';
const ASTRAGAL = { address: astragalAddr, abi: ASTRAGAL_ABI };
const VIEWS = { address: viewsAddr, abi: VIEWS_ABI };
const REGISTRY = { address: registryAddr, abi: REGISTRY_ABI };

function needAddr() {
  if (!astragalAddr || !registryAddr) throw new Error('set --astragal/--registry or ASTRAGAL_LIVE/REGISTRY_LIVE env');
}
function needViews() {
  if (!viewsAddr) throw new Error('set --views or VIEWS_LIVE/VIEWS_LAB env (frozen ABIs: reads live in AstragalViews, not the core)');
}

async function unifiedFromSecrets(secrets) {
  // The SDK-canonical account for a secp seed: pqc is shake256-derived
  // from pqcSecret (NOT mldsa87.keygen — that is a DIFFERENT key). The key
  // registered on chain and the key EthNativeSigner hybrid-signs with are
  // unified.pqc for some accounts and mldsa87.keygen for others (the house
  // keepers are keygen, measured 2026-11-30), so signMldsa() reads the
  // registered key instead of assuming either one.
  const sdk = await import('@qorechain/sdk');
  const secpBytes = Buffer.from(String(secrets.secp).replace(/^0x/, ''), 'hex');
  const pqcSeed = Buffer.from(String(secrets.pqcSecret).replace(/^0x/, ''), 'hex');
  return sdk.unifiedAccountFromSeed(new Uint8Array(secpBytes), { pqcSecret: new Uint8Array(pqcSeed) });
}

/** Pure: which PQ candidate the key registered on chain matches, or null. */
export function pickSigningKeyName(registered, keygenPk, unifiedPk) {
  const same = (a) => Boolean(a && registered && Buffer.from(a).equals(Buffer.from(registered)));
  if (same(keygenPk)) return 'keygen';
  if (same(unifiedPk)) return 'unified';
  return null;
}

const PK_TTL_MS = 5 * 60_000; // a key can be re-registered; never trust a stale read
const registeredPkCache = new Map(); // qor1 -> { pk, at }
async function registeredPkFor(qor1) {
  const hit = registeredPkCache.get(qor1);
  if (hit && Date.now() - hit.at < PK_TTL_MS) return hit.pk;
  const j = await restGet(`/qorechain/pqc/v1/account/${qor1}`);
  const b64 = j?.account?.public_key ?? j?.public_key;
  if (!b64) throw new Error(`${qor1} has no PQ key registered on chain; refusing to sign`);
  const pk = Uint8Array.from(Buffer.from(b64, 'base64'));
  registeredPkCache.set(qor1, { pk, at: Date.now() });
  return pk;
}
// keygen() costs ~0.8 s; derive each candidate once per process. The secrets are
// already resident in this process for its whole life, so memoising the keypair
// adds no new exposure (zeroising a memoised key would break the next sign).
const keypairCache = new Map(); // qor1 -> { keygen, unified }
async function keypairsFor(secrets) {
  const unified = await unifiedFromSecrets(secrets);
  const qor1 = toQor1(unified.evm);
  const hit = keypairCache.get(qor1);
  if (hit) return { qor1, unified, keygen: hit.keygen };
  const { mldsa87 } = await import('@qorechain/pqc');
  const seed = new Uint8Array(Buffer.from(String(secrets.pqcSecret).replace(/^0x/, ''), 'hex'));
  const keygen = mldsa87.keygen(seed);
  keypairCache.set(qor1, { keygen });
  return { qor1, unified, keygen };
}

async function signMldsa(secrets, digest) {
  // ML-DSA-87 sign of the QoreSign message with the key the chain actually has
  // REGISTERED for this account. This used to sign with unified.pqc on the
  // assumption that it is the registered key; for the house keepers it is not —
  // the chain holds mldsa87.keygen(pqcSecret) — so every relayed ack reverted
  // BadSignature at _requireSig and only the direct send (msg.sender == keeper,
  // where ack skips the check) ever landed. Measured 2026-11-30 on round 23:
  // four ack-relay-failed BadSignature, four acked-direct. The key is read from
  // the chain and the matching candidate signs; if neither matches, refuse.
  const { mldsa87 } = await import('@qorechain/pqc');
  const { qor1, unified, keygen } = await keypairsFor(secrets);
  const registered = await registeredPkFor(qor1);
  const which = pickSigningKeyName(registered, keygen.publicKey, unified.pqc.publicKey);
  if (!which) throw new Error(`${qor1} registered a PQ key that neither candidate reproduces; refusing to sign`);
  const msg = new TextEncoder().encode(pqMessage(digest));
  const sig = mldsa87.sign(which === 'keygen' ? keygen.secretKey : unified.pqc.secretKey, msg);
  return `0x${Buffer.from(sig).toString('hex')}`;
}

async function postApi(path, body) {
  const res = await fetch(`${apiUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${JSON.stringify(j.error ?? j).slice(0, 200)}`);
  return j;
}

/// Minimal EthBroadcaster over the LCD broadcast endpoint (same shape as
/// ops/window.mjs restBroadcaster, for the register bootstrap tx).
function restBroadcaster(rest) {
  return {
    async broadcastTx(txBytes) {
      const res = await fetch(`${rest}/cosmos/tx/v1beta1/txs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tx_bytes: Buffer.from(txBytes).toString('base64'), mode: 'BROADCAST_MODE_SYNC' }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`HTTP ${res.status} broadcast: ${JSON.stringify(j).slice(0, 200)}`);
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

async function readRound(r) {
  // Views, not core: frozen round()/timing() live in AstragalViews.
  // round() returns 13 UNNAMED values; map positionally (same order as the
  // scaffold tuple): openBlock, epoch, status, anchorCount, guestCount,
  // anchorsIncluded, guestsIncluded, unresolved, acksClosed, ackSeats,
  // certifiedMask, acc, value.
  const [raw, timing] = await memo(`round:${r}`, 2500, () => spaced(() => Promise.all([
    publicClient.readContract({ ...VIEWS, functionName: 'round', args: [BigInt(r)] }),
    publicClient.readContract({ ...VIEWS, functionName: 'timing', args: [BigInt(r)] }),
  ])));
  const round = {
    openBlock: raw[0], epoch: raw[1], status: raw[2], anchorCount: raw[3],
    guestCount: raw[4], anchorsIncluded: raw[5], guestsIncluded: raw[6],
    unresolved: raw[7], acksClosed: raw[8], ackSeats: raw[9],
    certifiedMask: raw[10], acc: raw[11], value: raw[12],
  };
  return { round, timing: timing.map(Number) };
}

async function mySeat(seat) {
  // seatInfo() returns a bare positional array (viem 2.x does not attach
  // named props) — map positionally via the same order as seatFields in
  // backend/src/seats.mjs: keeper, kemKeyHash, refundTo, bond,
  // activeFromEpoch, leaveEpoch, funder.
  const raw = await spaced(() => publicClient.readContract({ ...REGISTRY, functionName: 'seatInfo', args: [seat] }));
  const [keeper, kemKeyHash, refundTo, bond, activeFromEpoch, leaveEpoch, funder] = raw;
  return { keeper, kemKeyHash, refundTo, bond, activeFromEpoch, leaveEpoch, funder };
}

export async function runLoop(secrets, seat, opts = {}) {
  needAddr();
  needViews();
  const account = accountFromSecrets(secrets);
  const wallet = walletFromSecrets(secrets);
  // opts.state = in-memory state (backend worker: nothing is written to disk); otherwise a state file.
  const stPath = opts.statePath ?? statePath;
  const state = opts.state ?? await loadState(stPath, { acked: {}, posted: {}, shares: {} });
  if (opts.state && opts.statePath) Object.assign(opts.state, await loadState(stPath, {}), {});
  if (opts.state) { opts.state.acked ??= {}; opts.state.posted ??= {}; opts.state.shares ??= {}; }
  // In-memory state is persisted only when opts.statePath is also given (0600 file, written before each submit).
  const persist = opts.state && !opts.statePath ? async () => {} : () => saveState(stPath, state);
  log({ event: 'keeper-start', seat, keeper: account.address, api: apiUrl || 'direct-only' });

  // A keeper whose own EVM authorisation window has expired cannot send its tx
  // directly: the chain answers JSON-RPC -32602 and viem shows only "Missing or
  // invalid parameters". Check first so the log names the real reason and no
  // attempt is spent on a send that cannot land. Measured 2026-11-30: all four
  // keeper windows expired at block ~11012490 and round 21 Failed on it.
  const qor1Self = toQor1(account.address);
  async function evmWindowDead() {
    try {
      const w = await memo(`win:${qor1Self}`, 30_000, () => windowOf(qor1Self));
      if (!w) return null;
      const status = {
        live: w.live === undefined ? true : Boolean(w.live),
        remainingBlocks: Number(w.remaining_blocks ?? w.remainingBlocks ?? 0),
        remainingTxs: Number(w.remaining_txs ?? w.remainingTxs ?? 0),
      };
      // A window with blocks left but no transactions left cannot send either.
      if (!shouldRenew(status, { belowBlocks: 1, belowTxs: 1 })) return null;
      return `window cannot send (live ${status.live}, remaining_blocks ${status.remainingBlocks}, remaining_txs ${status.remainingTxs}, expiry ${w.expiry_height ?? '?'}) - run ops/renew-windows.mjs or the in-process window keeper`;
    } catch {
      return null;
    }
  }
  const tickMs = opts.tickMs ?? (process.env.LAB ? 2000 : 3000);
  // opts.rl = { standDownMs(), note(err), ok() }: the worker's shared 429 backoff (optional; the CLI has none).
  const rl = opts.rl ?? null;
  while (!opts.signal?.aborted) {
    const wait = rl?.standDownMs?.() ?? 0;
    if (wait > 0) await sleep(wait);
    try {
      const head = await memo('head', 2500, () => headBlock());
      const last = Number(await memo('last', 2500, () => spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'lastRound' }))));
      for (let r = Math.max(1, last - 2); r <= last; r++) {
        const { round, timing } = await readRound(r);
        const [, commitEnd, ackEnd, revealEnd, reconEnd] = timing;
        // --- ACK phase ---
        if (head >= commitEnd && head < ackEnd && !state.acked[r]) {
          const info = await mySeat(seat);
          if (info.keeper.toLowerCase() !== account.address.toLowerCase()) { log({ event: 'not-my-seat', round: r, seat }); continue; }
          const logs = await memo(`anchorlogs:${timing[0]}:${head}`, 8000, () => spaced(() => publicClient.getLogs({
            address: astragalAddr, fromBlock: BigInt(timing[0]), toBlock: BigInt(head),
            events: [{ type: 'event', name: 'AnchorCommitted', inputs: ASTRAGAL_ABI.find((e) => e.name === 'AnchorCommitted').inputs }],
          })).catch(() => []));
          let mask = 0;
          const anchors = [];
          for (const l of logs) {
            const anchor = l.args.anchor; const index = Number(l.args.index);
            const envLogs = await memo(`alllogs:${timing[0]}:${head}`, 8000, () => spaced(() => publicClient.getLogs({
              address: astragalAddr, fromBlock: BigInt(timing[0]), toBlock: BigInt(head),
            })).catch(() => []));
            const env = envLogs.map((x) => { try { return decodeEventLog({ abi: ASTRAGAL_ABI, data: x.data, topics: x.topics }); } catch { return null; } })
              .find((d) => d?.eventName === 'EnvelopeSealed' && Number(d.args.r) === r && d.args.anchor.toLowerCase() === anchor.toLowerCase() && Number(d.args.seat) === seat);
            if (!env) continue;
            let y;
            try {
              const pt = await openShare({ envelope: env.args.envelope, kemSeed: secrets.kemSeed });
              const bytes = Buffer.from(pt.slice(2), 'hex');
              // Plaintext = abi.encode(uint8(1), round, dealer, uint8(seat), y): 5x32 bytes.
              if (bytes.length !== 160) continue;
              if (bytes[31] !== 1) continue;
              const ptRound = Number(bytes.readBigUInt64BE(56));
              const ptDealer = `0x${bytes.subarray(76, 96).toString('hex')}`;
              if (ptRound !== r || ptDealer.toLowerCase() !== anchor.toLowerCase()) continue;
              if (bytes[127] !== seat) continue;
              y = BigInt(`0x${bytes.subarray(128).toString('hex')}`);
            } catch { continue; }
            const expect = shareCommit(astragalAddr, r, anchor, seat, y);
            const committed = l.args.shareCommits[seat - 1];
            if (expect.toLowerCase() !== committed.toLowerCase()) continue;
            mask |= 1 << index;
            anchors.push(anchor);
            state.shares[`${r}:${anchor}`] = { seat, y: y.toString() };
          }
          if (mask !== 0 || anchors.length > 0) {
            const deadline = head + 30;
            const local = ackDigest(astragalAddr, r, seat, account.address, mask, deadline);
            const onchain = await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'digestAck', args: [BigInt(r), seat, account.address, mask, BigInt(deadline)] }));
            if (local.toLowerCase() !== onchain.toLowerCase()) { log({ event: 'ack-digest-mismatch-refuse', round: r }); continue; }
            // Signing happens inside the try: a failed key lookup or a refused
            // sign must not stop the ack, because the DIRECT send from the
            // keeper's own account skips the on-chain signature check
            // (msg.sender == keeperOf), so it can carry an empty sig.
            try {
              const sig = await signMldsa(secrets, local);
              const res = await postApi('/api/ack', { round: r, seat, mask, deadline, sig });
              log({ event: 'acked-via-relay', round: r, seat, mask, txHash: res.txHash });
            } catch (relayErr) {
              // The relayer path is the primary one: say WHY it failed before
              // falling back, otherwise the only trace is the direct send's error
              // (measured 2026-11-30: round 21 lost its acks to a dead keeper
              // window while the relay reason was swallowed here).
              log({ event: 'ack-relay-failed', round: r, seat, err: String(relayErr?.message ?? relayErr).slice(0, 300) });
              const why = await evmWindowDead();
              if (why) { log({ event: 'ack-skipped-window-dead', round: r, seat, reason: why }); continue; }
              const hash = await wallet.writeContract({ ...ASTRAGAL, functionName: 'ack', args: [BigInt(r), seat, mask, BigInt(deadline), '0x'], gas: 319000n, gasPrice: await gasPrice13(), type: 'legacy' });
              log({ event: 'acked-direct', round: r, seat, mask, txHash: hash });
            }
            state.acked[r] = true;
            await persist();
          }
        }
        // --- RECON phase ---
        if (head >= revealEnd && head < reconEnd) {
          for (const key of Object.keys(state.shares)) {
            const [rr, anchor] = key.split(':');
            if (Number(rr) !== r || state.posted[key]) continue;
            const a = await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'anchorOf', args: [BigInt(r), anchor] }));
            // anchorOf() is a bare positional array too (state is 8th output,
            // index 7: secretCommit, sharesRoot, refundTo, bond, index,
            // ackedMask, postedMask, state). Named a.state is undefined.
            if (a[7] !== 3) continue; // Certified only
            const shareCommits = (await spaced(() => publicClient.getLogs({ address: astragalAddr, fromBlock: BigInt(timing[0]), toBlock: BigInt(head) })))
              .map((x) => { try { return decodeEventLog({ abi: ASTRAGAL_ABI, data: x.data, topics: x.topics }); } catch { return null; } })
              .find((d) => d?.eventName === 'AnchorCommitted' && d.args.anchor.toLowerCase() === anchor.toLowerCase());
            if (!shareCommits) continue;
            const { y } = state.shares[key];
            try {
              const res = await postApi('/api/share', { round: r, anchor, seat, y: `0x${BigInt(y).toString(16).padStart(64, '0')}`, shareCommits: shareCommits.args.shareCommits });
              log({ event: 'share-posted', round: r, anchor, seat, txHash: res.txHash });
            } catch (relayErr) {
              log({ event: 'share-relay-failed', round: r, anchor, seat, err: String(relayErr?.message ?? relayErr).slice(0, 300) });
              const why = await evmWindowDead();
              if (why) { log({ event: 'share-skipped-window-dead', round: r, anchor, seat, reason: why }); continue; }
              const hash = await wallet.writeContract({ ...ASTRAGAL, functionName: 'postShare', args: [BigInt(r), anchor, seat, BigInt(y), shareCommits.args.shareCommits], gas: 82500n, gasPrice: await gasPrice13(), type: 'legacy' });
              log({ event: 'share-posted-direct', round: r, anchor, seat, txHash: hash });
            }
            state.posted[key] = true;
            await persist();
          }
          // Reconstruct when >= T posted (try once per anchor).
          for (const key of Object.keys(state.posted)) {
            const [rr, anchor] = key.split(':');
            if (Number(rr) !== r || state.reconstructed?.[key]) continue;
            const posted = [];
            for (let s = 1; s <= 5; s++) {
              const [ok, y] = await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'sharePosted', args: [BigInt(r), anchor, s] }));
              if (ok) posted.push({ seat: s, y });
            }
            if (posted.length >= 3) {
              const xs = posted.slice(0, 3).map((p) => p.seat);
              const ys = posted.slice(0, 3).map((p) => p.y);
              // Interpolate at 0 via the integer relation: brute-force sClaim from local Lagrange.
              const sClaim = lagrangeAtZero(xs, ys);
              if (checkInterpolation(xs, ys, sClaim)) {
                const shareCommits = (await spaced(() => publicClient.getLogs({ address: astragalAddr, fromBlock: BigInt(timing[0]), toBlock: BigInt(head) })))
                  .map((x) => { try { return decodeEventLog({ abi: ASTRAGAL_ABI, data: x.data, topics: x.topics }); } catch { return null; } })
                  .find((d) => d?.eventName === 'AnchorCommitted' && d.args.anchor.toLowerCase() === anchor.toLowerCase());
                try {
                  const res = await postApi('/api/reconstruct', { round: r, anchor, seats: xs, sClaim: `0x${sClaim.toString(16).padStart(64, '0')}`, shareCommits: shareCommits.args.shareCommits });
                  log({ event: 'reconstructed', round: r, anchor, txHash: res.txHash });
                } catch (e) { log({ event: 'reconstruct-failed', round: r, anchor, error: String(e?.message ?? e).slice(0, 120) }); }
                state.reconstructed = { ...(state.reconstructed ?? {}), [key]: true };
                await persist();
              }
            }
          }
        }
        // Erase round secrets after settle/finalize.
        if (head >= reconEnd && state.secrets?.[r]) {
          eraseRoundSecrets(state, r);
          await persist();
        }
      }
      rl?.ok?.();
    } catch (err) {
      rl?.note?.(err);
      // err.details is where the chain's own words land (viem puts the node's
      // message there); without it a -32602 read only "Missing or invalid
      // parameters" and hid "the EVM authorisation window … exhausted".
      log({ event: 'tick-error', error: String(err?.message ?? err).slice(0, 200), details: String(err?.details ?? '').slice(0, 300) });
    }
    await sleep(tickMs);
  }
}

function lagrangeAtZero(xs, ys) {
  const P = 2n ** 256n - 189n;
  const mod = (x) => ((x % P) + P) % P;
  const inv = (a) => { let [old, nw] = [mod(a), 1n]; let [b, b2] = [P, 0n]; while (b !== 0n) { const q = old / b; [old, b] = [b, old - q * b]; [nw, b2] = [b2, nw - q * b2]; } return mod(nw); };
  let s = 0n;
  for (let i = 0; i < xs.length; i++) {
    let num = 1n, den = 1n;
    for (let j = 0; j < xs.length; j++) {
      if (i === j) continue;
      num = mod(num * BigInt(-xs[j]));
      den = mod(den * BigInt(xs[i] - xs[j]));
    }
    s = mod(s + ys[i] * num * inv(den));
  }
  return s;
}

if (isMain) {
const [secrets, seat] = await (async () => {
  if (cmd === 'init') {
    const { randomBytes } = await import('node:crypto');
    const secp = `0x${randomBytes(32).toString('hex')}`;
    const pqcSecret = randomBytes(32).toString('hex');
    const kemSeed = randomBytes(32).toString('hex');
    await (await import('node:fs/promises')).writeFile(secretsPath, JSON.stringify({ secp, pqcSecret, kemSeed }, null, 2), { mode: 0o600 });
    const account = accountFromSecrets({ secp });
    console.log(JSON.stringify({ secpAddress: account.address, qor1: toQor1(account.address), note: 'keys written to secrets file (mode 600); addresses only printed' }));
    process.exit(0);
  }
  return [await loadSecrets(secretsPath), Number(flag('--seat') ?? process.env.KEEPER_SEAT ?? 0)];
})();

if (cmd === 'check') {
  needAddr();
  const account = accountFromSecrets(secrets);
  const qor1 = toQor1(account.address);
  const ks = await restGet(`/qorechain/pqc/v1/account/${qor1}`).catch(() => null);
  const kem = await kemKeyOf(qor1);
  const bal = await publicClient.getBalance({ address: account.address });
  console.log(JSON.stringify({
    address: account.address, qor1,
    pqRegistered: Boolean(ks?.account?.public_key ?? ks?.key?.public_key ?? ks?.public_key),
    kemOnChain: Boolean(kem),
    kemKeyHash: kem ? kemKeyHash(kem) : null,
    balanceQor: (Number(bal) / 1e18).toFixed(6),
  }, null, 2));
  process.exit(0);
}
if (cmd === 'register') {
  // Real flow (wired 2026-11-29, @qorechain/sdk 0.14 + @qorechain/pqc +
  // @qorechain/qoreseal): TWO txs. TX 1 registers the PQC key
  // (MsgRegisterPQCKeyV2 + proof of possession, chain v3.2.3) ALONE,
  // classical — the chain accepts classical ONLY for the key registration
  // itself (SDK README); TX 2 registers the KEM key (ML-KEM-1024 from
  // kemSeed), hybrid, once the PQ key exists. LIVE LESSONS 2026-11-29:
  // bundling PQ+KEM in one tx was refused (code 8 "classical fallback
  // not allowed", txs 2E9083C9… classical and 85C89E43… hybrid); and the
  // registered key MUST be unified.pqc (shake256-derived from pqcSecret),
  // not mldsa87.keygen(pqcSecret) (a different key). The KEM key is
  // sealKeysFromSeed(kemSeed).mlkemPublicKey (1,568 B, validated before
  // broadcast). Re-registering the same key fails on chain (code 7), so
  // an already-registered account exits 0. Never print secrets.
  // Message construction was verified offline 2026-11-29 with ephemeral
  // keys: PoP signs + verifies, both msgs build with the right type URLs,
  // KEM key validates. Live run needs a funded secrets file (~0.13 QOR).
  const account = accountFromSecrets(secrets);
  const qor1 = toQor1(account.address);
  const already = await restGet(`/qorechain/pqc/v1/account/${qor1}`).catch(() => null);
  const alreadyKem = await kemKeyOf(qor1);
  if ((already?.key?.public_key ?? already?.public_key) && alreadyKem) {
    console.log(JSON.stringify({ already: true, address: account.address, qor1, kemKeyHash: kemKeyHash(alreadyKem) }));
    process.exit(0);
  }
  const sdk = await import('@qorechain/sdk');
  const seal = await import('@qorechain/qoreseal');
  const unified = await unifiedFromSecrets(secrets);
  if (unified.evm.toLowerCase() !== account.address.toLowerCase()) {
    throw new Error('unified account does not match the secrets-file secp address — refusing to register the wrong account');
  }
  const keypair = unified.pqc;
  // Per-key idempotency: skip TX 1 when THIS key is already registered
  // (a different on-chain key is a hard mismatch — refuse). LIVE LESSON
  // 2026-11-29: the relayer's single-message classical TX 1 threw code 8
  // yet LANDED (sequence 0→1, key on chain, 0.15 QOR charged) — never
  // trust the throw alone; always re-check on-chain state after a throw.
  const onChainPqB64 = already?.account?.public_key ?? already?.key?.public_key ?? already?.public_key ?? null;
  const pqAlready = Boolean(onChainPqB64 && Buffer.from(onChainPqB64, 'base64').equals(Buffer.from(keypair.publicKey)));
  if (onChainPqB64 && !pqAlready) throw new Error('a DIFFERENT PQC key is already registered for this account — refusing to overwrite it (rotate instead)');
  const pop = sdk.signProofOfPossession({ chainId: 'qorechain-diana', account: qor1, algorithmId: 1, keypair });
  if (!sdk.verifyProofOfPossession({ chainId: 'qorechain-diana', account: qor1, algorithmId: 1, publicKey: keypair.publicKey, proof: pop })) {
    throw new Error('proof of possession failed local verification — refusing to broadcast');
  }
  const kemPub = seal.sealKeysFromSeed(Buffer.from(String(secrets.kemSeed).replace(/^0x/, ''), 'hex')).mlkemPublicKey;
  sdk.validateKemPublicKey(kemPub, sdk.KEM_ALGORITHM_ML_KEM_1024);
  const gasPrice = await sdk.recommendedGasPriceUqor({ rest: REST });
  const fee = sdk.calculateFee(1_000_000, `${gasPrice}uqor`);
  let tx1Hash = null;
  if (!pqAlready) {
    // TX 1 — PQ key ONLY, classical. The chain accepts classical ONLY for
    // the key registration itself (README): bundling the KEM msg in the
    // same tx was refused live 2026-11-29 (code 8, both classical AND
    // hybrid). Single-message classical registration is the SDK's
    // documented bootstrap; KEM follows in tx 2 once the PQ key exists.
    const classical = new sdk.EthNativeSigner(unified, { signMode: 'classical', rest: REST });
    const auth = await restGet(`/cosmos/auth/v1beta1/accounts/${qor1}`);
    const acct = auth.account ?? {};
    try {
      const res = await classical.signAndBroadcast(restBroadcaster(REST), {
        chainId: 'qorechain-diana',
        messages: [sdk.buildRegisterPqcKeyMsg(qor1, { pqcKeypair: keypair, proofOfPossession: pop })],
        fee, accountNumber: BigInt(acct.account_number ?? '0'), sequence: BigInt(acct.sequence ?? '0'),
        memo: 'astragal keeper register pqc',
      });
      if (res.code !== 0) throw new Error(`register pqc failed code=${res.code}: ${String(res.rawLog ?? '').slice(0, 300)}`);
      tx1Hash = res.transactionHash;
    } catch (e) {
      const recheck = await restGet(`/qorechain/pqc/v1/account/${qor1}`).catch(() => null);
      const b64 = recheck?.account?.public_key ?? recheck?.key?.public_key ?? recheck?.public_key ?? null;
      if (b64 && Buffer.from(b64, 'base64').equals(Buffer.from(keypair.publicKey))) {
        console.error(JSON.stringify({ note: 'tx1 threw but the key landed on chain — continuing to KEM', thrown: String(e?.message ?? e).slice(0, 120) }));
      } else throw e;
    }
  }
  // TX 2 — KEM key, now hybrid (PQ key exists, so hybrid auth works).
  const hybrid = new sdk.EthNativeSigner(unified, { rest: REST });
  const auth2 = await restGet(`/cosmos/auth/v1beta1/accounts/${qor1}`);
  const acct2 = auth2.account ?? {};
  let tx2Hash = null;
  try {
    const res2 = await hybrid.signAndBroadcast(restBroadcaster(REST), {
      chainId: 'qorechain-diana',
      messages: [sdk.msg.pqc.registerKemKey({ sender: qor1, algorithmId: sdk.KEM_ALGORITHM_ML_KEM_1024, publicKey: kemPub })],
      fee, accountNumber: BigInt(acct2.account_number ?? '0'), sequence: BigInt(acct2.sequence ?? '0'),
      memo: 'astragal keeper register kem',
    });
    if (res2.code !== 0) throw new Error(`register kem failed code=${res2.code}: ${String(res2.rawLog ?? '').slice(0, 300)}`);
    tx2Hash = res2.transactionHash;
  } catch (e) {
    const kemRecheck = await kemKeyOf(qor1);
    if (kemRecheck) {
      console.error(JSON.stringify({ note: 'tx2 threw but the KEM key landed on chain — continuing to read-back', thrown: String(e?.message ?? e).slice(0, 120) }));
    } else throw e;
  }
  // Read-back: both keys must now be on chain.
  const kemAfter = await kemKeyOf(qor1);
  console.log(JSON.stringify({
    registered: true, address: account.address, qor1,
    txHash: tx1Hash, kemTxHash: tx2Hash, height: null,
    pqcPublicKeyHash: keccak256(`0x${Buffer.from(keypair.publicKey).toString('hex')}`),
    kemKeyHash: kemAfter ? kemKeyHash(kemAfter) : null,
  }));
  process.exit(0);
}
if (cmd === 'claim-seat') {
  needAddr();
  if (!seat || !flag('--refund')) { console.error('usage: claim-seat --seat N --refund 0x...'); process.exit(2); }
  const wallet = walletFromSecrets(secrets);
  const account = accountFromSecrets(secrets);
  const kem = await kemKeyOf(toQor1(account.address));
  if (!kem) { console.error('no KEM key registered on chain; run register first'); process.exit(2); }
  const head = await headBlock();
  const deadline = head + 100;
  const nonce = await publicClient.readContract({ ...REGISTRY, functionName: 'claimNonce', args: [seat] });
  const { seatClaimDigest } = await import('../backend/src/proto.mjs');
  const digest = seatClaimDigest(registryAddr, seat, account.address, kemKeyHash(kem), flag('--refund'), nonce, deadline);
  const sig = await signMldsa(secrets, digest);
  const hash = await wallet.writeContract({ ...REGISTRY, functionName: 'claimSeat', args: [seat, account.address, kemKeyHash(kem), flag('--refund'), BigInt(deadline), sig], value: 1000000000000000000n, gas: 400000n, gasPrice: await gasPrice13(), type: 'legacy' });
  log({ event: 'seat-claimed', seat, txHash: hash });
  process.exit(0);
}
if (cmd === 'leave') {
  needAddr();
  if (!seat) { console.error('usage: leave --seat N'); process.exit(2); }
  const wallet = walletFromSecrets(secrets);
  const account = accountFromSecrets(secrets);
  const head = await headBlock();
  const deadline = head + 100;
  const nonce = await publicClient.readContract({ ...REGISTRY, functionName: 'claimNonce', args: [seat] });
  const { seatLeaveDigest } = await import('../backend/src/proto.mjs');
  const digest = seatLeaveDigest(registryAddr, seat, account.address, nonce, deadline);
  const sig = await signMldsa(secrets, digest);
  const hash = await wallet.writeContract({ ...REGISTRY, functionName: 'leaveSeat', args: [seat, BigInt(deadline), sig], gas: 200000n, gasPrice: await gasPrice13(), type: 'legacy' });
  log({ event: 'seat-left', seat, txHash: hash });
  process.exit(0);
}
if (cmd === 'run') {
  if (!seat) { console.error('usage: run --seat N [--relay URL]'); process.exit(2); }
  await runLoop(secrets, seat);
}
console.error('usage: keeper.mjs <init|register|check|claim-seat|run|leave> --secrets <file>');
process.exit(2);
}
