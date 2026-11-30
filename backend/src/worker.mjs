// Round worker: runs the four house keepers and the house anchor INSIDE the API process so a round
// can open, commit, ack, reveal and finalize with nobody at a terminal. It reuses the SAME
// keeper/keeper.mjs runLoop and keeper/anchor.mjs runAnchor the team ran by hand (no second
// implementation). One process, one event loop, one set of loaded modules, no child processes and
// no key files: the keys live only in process memory, loaded from one env var. Round state (keeper acks and posted shares, the anchor's per-round secret) is written to 0600 files before each submit and reloaded at start. (A first try with
// five child processes reached about 430 MB of 512 MB on Render Starter and was rolled back.)
// autodrive.mjs still opens rounds and closes acks / finalizes; this file adds the keepers.
//
// Safety:
//  - Off unless KEEPER_WORKER=1 and DRIVE_PAUSED != 1 and KEEPER_SECRETS_JSON parses to the expected
//    shape ({"k1".."k4","anchor"}, each {secp, pqcSecret, kemSeed}). Diana testnet only (CHAIN_ID 9800).
//  - Keeper reads are shared (2.5 s cache) and tick every 6 s, seats staggered by 1.5 s.
//  - Stale-round guard every 90 s over a 20-round window; only round() and timing() are read, and
//    terminal rounds (not Open) are cached for good, so after the first pass only Open rounds are
//    re-read. An Open round more than 20 blocks past reconEnd is closed as Failed via the
//    permissionless finalize (up to 3 per tick), logged with its tx hash.
//  - State lives in 0600 files on the instance disk (keeper-N-state.json, anchor-state.json, reloaded at
//    start). Render's disk is ephemeral: a redeploy, an env change or an instance restart wipes it, so
//    never redeploy or change env while a round is open (that round's anchor secret is then lost and
//    the anchor forfeits its bond share for that round).
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backingOff, isRateLimit, keeperStandDownMs, noteRateLimit, noteSuccess } from './backoff.mjs';
import { setWorkerUp } from './opengate.mjs';
import { config } from './config.mjs';
import { publicClient, headBlock, keeperWallet } from './chain.mjs';
import { relay, setFallbackSenders, setFallbackTargets } from './relayer.mjs';
import { contractFor, viewsFor } from './round.mjs';

// Round state (acks, posted shares, the anchor's per-round secret) is written to 0600 files here BEFORE each
// submit. Render's disk is ephemeral: a redeploy, env change or OOM restart wipes it, so never redeploy or
// change env while a round is open. Keys themselves are never written; they live in memory only.
const STATE_DIR = process.env.WORKER_STATE_DIR || join(tmpdir(), 'astragal-worker');
// Keepers and the anchor consult the shared 429 backoff, capped at 60 s per stand-down.
const RL = {
  standDownMs: () => keeperStandDownMs(),
  note: (err) => { if (isRateLimit(err)) noteRateLimit(); },
  ok: () => noteSuccess(),
};
const KEEPER_TICK_MS = 6000;
const STAGGER_MS = 1500;
const GUARD_EVERY_MS = 90_000;
const WINDOW = 20;
const MAX_STALE_PER_TICK = 3;

function log(event, extra = {}) {
  console.log(JSON.stringify({ service: 'astragal-worker', event, ...extra }));
}

export const KEY_RE = /^0x[0-9a-fA-F]{64}$/;
export const HEX_RE = /^(0x)?[0-9a-fA-F]{64}$/;
export const NAMES = ['k1', 'k2', 'k3', 'k4', 'anchor'];


/** Pure: validate the secrets JSON without echoing any of it. Returns { ok, reason }. */
export function validateSecrets(raw) {
  let j;
  try { j = JSON.parse(raw); } catch { return { ok: false, reason: 'KEEPER_SECRETS_JSON is not JSON (not shown)' }; }
  if (!j || typeof j !== 'object') return { ok: false, reason: 'KEEPER_SECRETS_JSON has the wrong shape' };
  for (const n of NAMES) {
    const s = j[n];
    if (!s || !KEY_RE.test(String(s.secp ?? '')) || !HEX_RE.test(String(s.pqcSecret ?? '')) || !HEX_RE.test(String(s.kemSeed ?? ''))) {
      return { ok: false, reason: `entry ${n} is missing or malformed (not shown)` };
    }
  }
  return { ok: true, parsed: j };
}

/** Pure: restart delay, doubles from 5 s to a 60 s ceiling. */
export function backoffMs(failures) {
  return Math.min(60_000, 5_000 * 2 ** Math.max(0, failures - 1));
}

/** Pure: is a round stale enough to close as Failed? status 1 = Open; head must be past reconEnd + grace. */
export function isStale(status, head, reconEnd, graceBlocks = 20) {
  return status === 1 && reconEnd > 0 && head > reconEnd + graceBlocks;
}

/** Pure: from [{round,status,reconEnd}], every Open round past reconEnd + grace, oldest first. */
export function staleRounds(rounds, head, grace = 20) {
  return rounds.filter((r) => isStale(r.status, head, r.reconEnd, grace)).map((r) => r.round).sort((a, b) => a - b);
}

const terminal = new Map(); // round -> true once its status is not Open (never re-read)
const staleLogged = new Map(); // round -> last log ms (throttle)

async function staleGuard() {
  const core = contractFor('live');
  const views = viewsFor('live');
  if (!core || !views) return;
  const last = Number(await publicClient.readContract({ ...views, functionName: 'lastRound' }));
  if (last < 1) return;
  const head = await headBlock();
  const rounds = [];
  for (let r = last; r >= Math.max(1, last - WINDOW + 1); r--) {
    if (terminal.has(r)) continue;
    try {
      const [raw, timing] = await Promise.all([
        publicClient.readContract({ ...views, functionName: 'round', args: [BigInt(r)] }),
        publicClient.readContract({ ...views, functionName: 'timing', args: [BigInt(r)] }),
      ]);
      const status = Number(raw[2]);
      if (status !== 1) { terminal.set(r, true); continue; }
      rounds.push({ round: r, status, reconEnd: Number(timing[4]) });
    } catch { /* unreadable round: skip it this tick */ }
  }
  for (const r of staleRounds(rounds, head).slice(0, MAX_STALE_PER_TICK)) {
    try {
      const tx = await relay({ address: core.address, abi: core.abi, functionName: 'finalize', args: [BigInt(r)], gas: config.GAS_FINALIZE });
      log('stale-round-closed', { round: r, txHash: tx.txHash, block: tx.blockNumber });
    } catch (err) {
      // 422 = contract says not yet / already done; 503 = relayer window not available. Both expected.
      if (err?.status === 422 || err?.status === 503) continue;
      const now = Date.now();
      if (now - (staleLogged.get(r) ?? 0) < 600_000) continue;
      staleLogged.set(r, now);
      log('stale-close-error', { round: r, status: err?.status, msg: String(err?.message ?? err).slice(0, 160) });
    }
  }
}

const sleep = (ms, signal) => new Promise((res) => { const t = setTimeout(res, ms); signal?.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });

/** Run fn forever with a backoff after each exit or throw, until aborted. Nothing thrown is echoed. */
async function forever(name, fn, signal, afterCleanExitMs = 0) {
  let failures = 0;
  while (!signal.aborted) {
    const t0 = Date.now();
    let clean = false;
    try { await fn(); clean = true; } catch (e) { if (isRateLimit(e)) log('loop-rate-limited', { name, backoffMs: noteRateLimit() }); else log('loop-error', { name }); }
    if (signal.aborted) break;
    failures = clean || Date.now() - t0 > 120_000 ? 0 : failures + 1;
    await sleep(clean ? afterCleanExitMs : backoffMs(failures), signal);
  }
}

export function startWorker() {
  const noop = () => {};
  if (process.env.KEEPER_WORKER !== '1') return noop;
  if (config.DRIVE_PAUSED === '1') { log('disabled', { reason: 'DRIVE_PAUSED=1' }); return noop; }
  if (String(config.CHAIN_ID) !== '9800') { log('refused', { reason: 'not Diana testnet' }); return noop; }
  const v = validateSecrets(process.env.KEEPER_SECRETS_JSON ?? '');
  if (!v.ok) { log('disabled', { reason: v.reason }); return noop; }
  try { mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 }); } catch { log('state-dir-failed'); return noop; }
  const abort = new AbortController();
  process.env.API_URL = `http://127.0.0.1:${process.env.PORT ?? '3000'}`; // keeper programs read it at import time
  void (async () => {
    let keeper, anchor;
    try {
      keeper = await import('../../keeper/keeper.mjs');
      anchor = await import('../../keeper/anchor.mjs');
    } catch {
      log('keeper-import-failed');
      return;
    }
    ['k1', 'k2', 'k3', 'k4'].forEach((n, i) => {
      const state = {};
      const statePath = join(STATE_DIR, `keeper-${i + 1}-state.json`);
      void (async () => {
        await sleep(i * STAGGER_MS, abort.signal);
        await forever(n, () => keeper.runLoop(v.parsed[n], i + 1, { state, statePath, tickMs: KEEPER_TICK_MS, signal: abort.signal, rl: RL }), abort.signal);
      })();
    });
    const anchorState = { secrets: {} };
    void forever('anchor', () => anchor.runAnchor({ secrets: v.parsed.anchor, state: anchorState, statePath: join(STATE_DIR, 'anchor-state.json'), rl: RL, rounds: 1, signal: abort.signal }), abort.signal, 20_000);
    // EVM window keeper (Spec 6.3). A keeper or anchor whose window expired
    // cannot send at all: the chain answers JSON-RPC -32602 and the keeper's log
    // line showed only "Missing or invalid parameters". Measured 2026-11-30: all
    // four keeper windows expired at block ~11012490 and round 21 Failed on it.
    // The window lasts ~17,280 blocks (~7 h), so it must be renewed in place.
    // Off with WINDOW_KEEPER=0; same secrets, same process, no new secret.
    if (process.env.WINDOW_KEEPER !== '0') {
      try {
        const wk = await import('../../keeper/window-keeper.mjs');
        const wlog = (o) => { const { service, event, ...rest } = o; log(event, rest); };
        // Never renew while a round is Open: the keepers are mid-send, and a
        // renewal spends that account's cosmos sequence and gas in the same
        // window. Bounded: the keeper holds back at most WINDOW_RENEW_DEFER_CAP
        // ticks (6 x 300 s), and an unreadable round state counts as a hold,
        // never as "not open".
        const roundIsOpen = async () => {
          const views = viewsFor('live');
          if (!views) return false;
          const last = Number(await publicClient.readContract({ ...views, functionName: 'lastRound' }));
          if (!last) return false;
          const raw = await publicClient.readContract({ ...views, functionName: 'round', args: [BigInt(last)] });
          return Number(raw[2]) === 1;
        };
        wk.startWindowKeeper(v.parsed, {
          log: wlog,
          everyMs: Number(process.env.WINDOW_RENEW_EVERY_S ?? 300) * 1000,
          belowBlocks: Number(process.env.WINDOW_RENEW_BELOW_BLOCKS ?? 3000),
          allowedTargets: [config.ASTRAGAL_LIVE, config.REGISTRY_LIVE].filter(Boolean),
          roundIsOpen,
          deferCap: Number(process.env.WINDOW_RENEW_DEFER_CAP ?? 6),
        });
      } catch (err) {
        log('window-keeper-failed', { msg: String(err?.message ?? err).slice(0, 160) });
      }
    }
    setWorkerUp(true);
    // Driver sender fallback: while the relayer's window is live the relayer
    // sends; if it is not, the driver sends the same permissionless calls
    // (openRound, closeAcks, finalize, settleAnchor) from a keeper's own EVM
    // account, whose window allows the Astragal contracts. No new secret.
    try {
      const senders = ['k1', 'k2', 'k3', 'k4']
        .map((n) => ({ name: n, wallet: keeperWallet(n, v.parsed[n]?.secp) }))
        .filter((s) => s.wallet);
      setFallbackSenders(senders);
      // The keeper windows admit exactly these targets (the window keeper opens
      // them with the same list), so the fallback is gated to them: raffle, dice,
      // router and sponsor relays fail honestly while the relayer window is down.
      const targets = [config.ASTRAGAL_LIVE, config.REGISTRY_LIVE].filter(Boolean);
      setFallbackTargets(targets);
      log('driver-fallback-ready', { senders: senders.map((s) => s.name), targets });
    } catch (err) {
      log('driver-fallback-failed', { msg: String(err?.message ?? err).slice(0, 160) });
    }
    log('started', { keepers: 4, keeperTickMs: KEEPER_TICK_MS, anchor: 1, windowKeeper: process.env.WINDOW_KEEPER !== '0', mode: 'single process, keys in memory, round state in 0600 files on the instance disk (ephemeral)' });
  })();
  let busy = false;
  const guard = setInterval(async () => {
    if (busy || config.DRIVE_PAUSED === '1' || backingOff()) return;
    busy = true;
    try { await staleGuard(); noteSuccess(); } catch (err) {
      if (isRateLimit(err)) log('guard-rate-limited', { backoffMs: noteRateLimit() });
      else log('guard-error', { msg: String(err?.message ?? err).slice(0, 160) });
    } finally { busy = false; }
  }, GUARD_EVERY_MS);
  guard.unref?.();
  return function stop() {
    clearInterval(guard);
    setWorkerUp(false);
    abort.abort();
    log('stopped');
  };
}
