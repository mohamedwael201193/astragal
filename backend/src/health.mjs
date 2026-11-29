// /api/health (Spec 6.2): relayer address/balance, window status, contract
// addresses, head block, last finalized round, keepers seen in last 30 min,
// warnings: relayer-balance | relayer-window | driver-stale.
// Never let the window expire: renewal workflow + warnings (pitfall 7).
import { config, hasRelayerKey } from './config.mjs';
import { publicClient, headBlock, relayerAddress } from './chain.mjs';
import { relayerBalanceQor, windowStatus } from './relayer.mjs';
import { viewsFor } from './round.mjs';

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

export async function health() {
  const warnings = [];
  const head = await headBlock().catch(() => null);
  const relayer = relayerAddress();
  let balance = null;
  let window = { live: false, reason: 'no relayer key configured' };
  if (relayer) {
    balance = await relayerBalanceQor().catch(() => null);
    if (balance !== null && balance < config.RELAYER_LOW_BALANCE_QOR) warnings.push('relayer-balance');
    try {
      window = await windowStatus(qor1From0x(relayer));
    } catch { window = { live: false, reason: 'window read failed' }; }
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
  let lastFinalized = null;
  try {
    const v = viewsFor('live');
    if (v) {
      const last = Number(await publicClient.readContract({ ...v, functionName: 'lastRound' }));
      lastFinalized = last;
    }
  } catch { /* health must not fail on a contract read */ }
  return {
    network: 'diana-testnet', ok: warnings.length === 0, headBlock: head,
    relayer: relayer ? { address: relayer, balanceQor: balance } : null,
    window, contracts, lastFinalizedRound: lastFinalized,
    relayMode: 'window', // hybrid lane NOT used (P3)
    warnings,
  };
}
