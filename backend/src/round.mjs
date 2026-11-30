// Round snapshots (Spec 6.2): GET /api/round/:id, /api/rounds?limit=20.
// Server-cached 30 s so the UI spares the shared per-IP Cloudflare limit.
// Reads contract views + decoded logs; never trusts the relayer.
import { decodeEventLog, keccak256, toHex } from 'viem';
import { config } from './config.mjs';
import { publicClient, getLogsPaged, headBlock, withRetry } from './chain.mjs';
import { ASTRAGAL_ABI, VIEWS_ABI } from './abi/astragal.mjs';

export const STATUS = ['None', 'Open', 'Finalized', 'Failed'];
const cache = new Map(); // key -> { at, value }
const TTL_MS = 30_000;

function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const p = fn().then((v) => { cache.set(key, { at: Date.now(), value: v }); return v; });
  cache.set(key, { at: 0, value: p }); // stampede guard: concurrent callers share the promise
  return p;
}

export function contractFor(instance) {
  const addr = instance === 'lab' ? config.ASTRAGAL_LAB : config.ASTRAGAL_LIVE;
  if (!addr) return null;
  return { address: addr, abi: ASTRAGAL_ABI };
}

// Views (Spec 3.6, gate 2.G split): the frozen core NO LONGER exposes the
// read functions — round/timing/randomness/strength/isStrong/lastRound/
// derive/digest*/status/openRoundFor/anchorOf/... live ONLY in AstragalViews
// and must be called against the Views address. Writes and events stay on
// the core (contractFor). Frozen Views round() returns 13 UNNAMED values —
// order per contracts/src/AstragalViews.sol (openBlock, epoch, status,
// anchorCount, guestCount, anchorsIncluded, guestsIncluded, unresolved,
// acksClosed, ackSeats, certifiedMask, acc, value); callers must map
// positionally, never by name (see roundFields below).
export function viewsFor(instance) {
  const addr = instance === 'lab' ? config.VIEWS_LAB : config.VIEWS_LIVE;
  if (!addr) return null;
  return { address: addr, abi: VIEWS_ABI };
}

export function roundFields(raw) {
  const [openBlock, epoch, status, anchorCount, guestCount, anchorsIncluded,
    guestsIncluded, unresolved, acksClosed, ackSeats, certifiedMask, acc, value] = raw;
  return { openBlock, epoch, status, anchorCount, guestCount, anchorsIncluded,
    guestsIncluded, unresolved, acksClosed, ackSeats, certifiedMask, acc, value };
}

export async function roundSnapshot(id, instance = 'live') {
  return cached(`round:${instance}:${id}`, async () => {
    const v = viewsFor(instance);
    if (!v) throw Object.assign(new Error('views contract not deployed for this instance'), { status: 503, code: 'ContractUnset' });
    const r = BigInt(id);
    const [rawRound, timing, randomness, strength] = await withRetry(() => Promise.all([
      publicClient.readContract({ ...v, functionName: 'round', args: [r] }),
      publicClient.readContract({ ...v, functionName: 'timing', args: [r] }),
      publicClient.readContract({ ...v, functionName: 'randomness', args: [r] }),
      publicClient.readContract({ ...v, functionName: 'strength', args: [r] }),
    ]), { label: `round:${id}` });
    const round = roundFields(rawRound);
    const head = await headBlock();
    const [openBlock, commitEnd, ackEnd, revealEnd, reconEnd] = timing.map(Number);
    return {
      network: 'diana-testnet', instance, round: Number(id),
      status: STATUS[Number(round.status)] ?? 'None',
      openBlock, commitEnd, ackEnd, revealEnd, reconEnd,
      epoch: Number(round.epoch),
      anchorCount: Number(round.anchorCount), guestCount: Number(round.guestCount),
      anchorsIncluded: Number(round.anchorsIncluded), guestsIncluded: Number(round.guestsIncluded),
      unresolved: Number(round.unresolved), acksClosed: round.acksClosed,
      ackSeats: round.ackSeats, certifiedMask: round.certifiedMask,
      value: randomness[1] ? randomness[0] : null, ready: randomness[1],
      strong: await publicClient.readContract({ ...v, functionName: 'isStrong', args: [r] }),
      anchorsIncludedCount: Number(strength[0]), guestsIncludedCount: Number(strength[1]),
      asOfBlock: head,
    };
  });
}

export async function latestRounds(limit = 20, instance = 'live') {
  const v = viewsFor(instance);
  if (!v) throw Object.assign(new Error('views contract not deployed for this instance'), { status: 503, code: 'ContractUnset' });
  const last = Number(await publicClient.readContract({ ...v, functionName: 'lastRound' }));
  const ids = [];
  for (let i = last; i > 0 && ids.length < limit; i--) ids.push(i);
  return Promise.all(ids.map((id) => roundSnapshot(id, instance)));
}

// lastFinalizedRound (review #7, 2026-11-29): /api/health used to report
// `lastRound` — the latest round NUMBER — as the last FINALIZED round.
// That is wrong whenever the latest round is not Finalized (live case:
// round 14 Failed, 13 Finalized, so health said 14). The field must be
// the latest round whose status is Finalized, computed from the same
// snapshots /api/rounds returns. Null when nothing in the window is
// Finalized (e.g. all Failed, or no rounds yet).
export function lastFinalizedRoundOf(rounds) {
  const finalized = (rounds ?? []).filter((r) => r?.status === 'Finalized');
  if (!finalized.length) return null;
  return Math.max(...finalized.map((r) => Number(r.round)));
}

export async function lastFinalizedRound(instance = 'live') {
  return lastFinalizedRoundOf(await latestRounds(20, instance));
}

// Decoded logs for a round (paged, <= 5,000-block ranges). Used by /verify,
// /api/envelopes and the archiver. Logs older than the retention horizon may
// be pruned — every finalized round is archived to evidence/rounds/<core8>-<instance>-<n>.json (first deployment: evidence/rounds/previous-deployment/<n>.json).
export async function roundLogs(id, instance = 'live') {
  const c = contractFor(instance);
  if (!c) throw Object.assign(new Error('contract not deployed for this instance'), { status: 503, code: 'ContractUnset' });
  const snap = await roundSnapshot(id, instance);
  const head = snap.asOfBlock;
  const from = Math.max(0, snap.openBlock - 10);
  const logs = await getLogsPaged({ address: c.address, topics: [], fromBlock: from, toBlock: head });
  const out = [];
  for (const log of logs) {
    try {
      const d = decodeEventLog({ abi: ASTRAGAL_ABI, data: log.data, topics: log.topics });
      if (d.args?.round !== undefined && Number(d.args.round) !== Number(id)) continue;
      if (d.args?.r !== undefined && Number(d.args.r) !== Number(id)) continue;
      out.push({ event: d.eventName, args: serialiseArgs(d.args), blockNumber: Number(log.blockNumber), txHash: log.transactionHash, logIndex: Number(log.logIndex) });
    } catch { /* not an Astragal event in this range */ }
  }
  return out;
}

function serialiseArgs(args) {
  const o = {};
  for (const [k, v] of Object.entries(args)) o[k] = typeof v === 'bigint' ? v.toString() : v;
  return o;
}

export async function envelopesFor(roundId, anchor, instance = 'live') {
  const logs = await roundLogs(roundId, instance);
  return logs
    .filter((l) => l.event === 'EnvelopeSealed' && l.args.anchor?.toLowerCase() === anchor.toLowerCase())
    .map((l) => ({ seat: Number(l.args.seat), envelope: l.args.envelope, txHash: l.txHash }));
}
