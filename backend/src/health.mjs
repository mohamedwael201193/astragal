// /api/health (Spec 6.2): relayer address/balance, window status, contract
// addresses, head block, last finalized round, keepers seen in last 30 min,
// warnings: relayer-balance | relayer-window | driver-stale.
// Never let the window expire: renewal workflow + warnings (pitfall 7).
import { config, hasRelayerKey } from './config.mjs';
import { headBlock, relayerAddress } from './chain.mjs';
import { relayerBalanceQor, windowStatus } from './relayer.mjs';
import { lastFinalizedRound } from './round.mjs';

export function qor1From0x(address) {
  // bech32 encode of the same 20 bytes, prefix 'qor'. Pure JS, no dep.
  // BIP-173 hrp expansion is [c>>5 ...] + [0] + [c&31 ...] — the earlier
  // copy (and keeper/lib/chain.mjs toQor1) omitted the LOW parts, which
  // produced a wrong checksum: every qor1 ended ...avvznpc instead of the
  // valid ...a6frcus and the chain refused it ("decoding bech32 failed").
  // Fixed 2026-11-29; cross-checked against @qorechain/sdk evmToQor.
  const bytes = Buffer.from(address.slice(2), 'hex');
  const words = bech32ToWords(bytes);
  return `qor1${bech32Encode(words)}`;
}
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function bech32ToWords(bytes) {
  let acc = 0, bits = 0; const out = [];
  for (const b of bytes) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; out.push((acc >> bits) & 31); } }
  if (bits) out.push((acc << (5 - bits)) & 31);
  return out;
}
function bech32Encode(words) {
  // checksum over hrp 'qor' (polymod); standard bech32 (BIP-173 hrpExpand).
  const hrp = 'qor';
  const values = [...hrp].map((c) => c.charCodeAt(0) >> 5);
  const low = [...hrp].map((c) => c.charCodeAt(0) & 31);
  const data = [...values, 0, ...low, ...words];
  const polymod = (vals) => {
    let chk = 1;
    for (const v of vals) {
      const b = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3][i];
    }
    return chk;
  };
  const pm = polymod([...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  const cs = Array.from({ length: 6 }, (_, i) => (pm >> (5 * (5 - i))) & 31);
  return [...words, ...cs].map((w) => CHARSET[w]).join('');
}

/// @notice bech32 decode of a qor1 address to 0x hex (checksum verified).
/// Throws on a bad prefix, bad charset, or bad checksum. Pure JS, no dep.
export function qor1To0x(qor1) {
  if (typeof qor1 !== 'string' || !qor1.startsWith('qor1')) throw new Error('not a qor1 address');
  const data = qor1.slice(4);
  const vals = [...data].map((c) => { const i = CHARSET.indexOf(c); if (i < 0) throw new Error('bad bech32 charset'); return i; });
  const hrp = 'qor';
  const check = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31), vals);
  let chk = 1;
  for (const v of check) {
    const b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3][i];
  }
  if (chk !== 1) throw new Error('bad bech32 checksum');
  const words = vals.slice(0, -6);
  let acc = 0, bits = 0; const bytes = [];
  for (const w of words) { acc = (acc << 5) | w; bits += 5; while (bits >= 8) { bits -= 8; bytes.push((acc >> bits) & 255); } }
  if (bytes.length !== 20) throw new Error('bad bech32 length');
  return `0x${Buffer.from(bytes).toString('hex')}`;
}

async function computeHealth() {
  // Instant-navigation rule (user standing order 2026-11-29): /api/health
  // is the liveness probe the frontend hits on load, so its four chain
  // reads run CONCURRENTLY (was sequential: head -> balance -> window ->
  // lastRound, ~4x the slowest call). Each read fails soft to null so
  // health never 500s on one slow dependency. lastFinalizedRound is the
  // latest round whose status is Finalized (review #7: NOT the latest
  // round number — round 14 Failed while 13 was Finalized, and health
  // wrongly reported 14); it shares the 30 s round cache with /api/rounds.
  const warnings = [];
  const relayer = relayerAddress();
  const [head, balance, window, lastFinalized] = await Promise.all([
    headBlock().catch(() => null),
    relayer ? relayerBalanceQor().catch(() => null) : null,
    relayer
      ? windowStatus(qor1From0x(relayer)).catch(() => ({ live: false, reason: 'window read failed' }))
      : { live: false, reason: 'no relayer key configured' },
    lastFinalizedRound('live').catch(() => null),
  ]);
  if (relayer) {
    if (balance !== null && balance < config.RELAYER_LOW_BALANCE_QOR) warnings.push('relayer-balance');
    if (!window.live) warnings.push('relayer-window');
    else if ((window.remainingBlocks ?? 0) < 8000 || (window.remainingTxs ?? 0) < 100) warnings.push('relayer-window');
  } else {
    warnings.push('relayer-window');
  }
  const contracts = {
    astragalLive: config.ASTRAGAL_LIVE || null, registryLive: config.REGISTRY_LIVE || null,
    astragalLab: config.ASTRAGAL_LAB || null, registryLab: config.REGISTRY_LAB || null,
    viewsLive: config.VIEWS_LIVE || null, viewsLab: config.VIEWS_LAB || null,
    raffleLive: config.RAFFLE_LIVE || null, routerLive: config.ROUTER_LIVE || null,
    sponsor: config.SPONSOR_CONTRACT || null,
  };
  return {
    network: 'diana-testnet', ok: warnings.length === 0, commit: process.env.RENDER_GIT_COMMIT ?? null, headBlock: head,
    relayer: relayer ? { address: relayer, balanceQor: balance } : null,
    window, contracts, lastFinalizedRound: lastFinalized,
    relayMode: 'window', // hybrid lane NOT used (P3)
    // Round cadence, public so the page can count down to the next round with real numbers.
    cadence: {
      autoDrive: config.AUTO_DRIVE === '1' && config.DRIVE_PAUSED !== '1',
      driveIdleMin: Number(config.DRIVE_IDLE_MIN),
      openCooldownMin: Number(config.OPEN_COOLDOWN_MIN),
      blockSeconds: 1.5,
    },
    warnings,
  };
}

// /api/health never waits on the chain. The Render health check times out after 5 s, and the chain calls
// retry with backoff when the shared per-IP limit answers 429, so a request that awaited them could hang and
// get the instance restarted. A snapshot is refreshed in the background (at most one refresh at a time, 30 s
// apart) and served with its age; before the first snapshot it answers a warming-up object.
let snap = null;
let snapAt = 0;
let refreshing = false;
const REFRESH_TIMEOUT_MS = 8000;
// One computeHealth at a time: `refreshing` clears only when that computation settles, even if it runs past
// the 8 s mark (the timeout only logs), so slow chain reads can never pile up behind each other.
export function refreshHealth() {
  if (refreshing) return;
  refreshing = true;
  const timer = setTimeout(() => console.log(JSON.stringify({ service: 'astragal-health', event: 'refresh-slow', afterMs: REFRESH_TIMEOUT_MS })), REFRESH_TIMEOUT_MS);
  computeHealth()
    .then((h) => { if (h.headBlock !== null) { snap = h; snapAt = Date.now(); } else console.log(JSON.stringify({ service: 'astragal-health', event: 'refresh-no-head' })); })
    .catch((err) => console.log(JSON.stringify({ service: 'astragal-health', event: 'refresh-failed', msg: String(err?.message ?? err).slice(0, 120) })))
    .finally(() => { clearTimeout(timer); refreshing = false; });
}
export async function health() {
  const age = snap ? Math.round((Date.now() - snapAt) / 1000) : null;
  if (age === null || age >= 30) refreshHealth();
  if (!snap) {
    return {
      network: 'diana-testnet', ok: false, commit: process.env.RENDER_GIT_COMMIT ?? null, headBlock: null,
      relayer: null, window: null, lastFinalizedRound: null, relayMode: 'window',
      warnings: ['health-warming-up'], stale: true, ageSeconds: null,
    };
  }
  const stale = age > 120;
  return { ...snap, ok: snap.ok && !stale, ageSeconds: age, stale, commit: process.env.RENDER_GIT_COMMIT ?? null };
}
