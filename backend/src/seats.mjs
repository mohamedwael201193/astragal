// Seat table + funding trace (Spec 2.16, Spec 6.2 additions, J1-02 / J1-03).
// - Labels come from ops/accounts.json (committed). TEAM = in the file.
// - TEAM-FUNDED = first inbound QOR came from a TEAM address (depth 2).
// - SPONSORED = first inbound came from the AstragalSponsor contract.
// - OUTSIDE = none of the above AND the funding trace succeeded.
// - UNTRACED = the trace failed (API limit, pruned history): displayed as
//   unverified and NEVER counted as OUTSIDE (J1-03 — if probe P19 fails,
//   OUTSIDE collapses to UNTRACED by design, not by accident).
// - Independence status is COMPUTED from chain state, never typed (J1-02):
//   INDEPENDENT iff (TEAM + TEAM-FUNDED seats) <= 2 and OUTSIDE >= 3;
//   PARTIAL iff OUTSIDE >= 1; else TEAM-HEAVY.
//   Launch state is 4 TEAM seats -> TEAM-HEAVY, labelled everywhere.
// Cached 5 min.
import { readFile } from 'node:fs/promises';
import { keccak256 } from 'viem';
import { config } from './config.mjs';
import { publicClient, restGet, withRetry } from './chain.mjs';
import { REGISTRY_ABI } from './abi/others.mjs';

const CACHE_MS = 5 * 60_000;
let cache = null;
let accountsCache = null;

export async function loadAccounts() {
  if (accountsCache) return accountsCache;
  try {
    const raw = await readFile(new URL('../config/own-accounts.json', import.meta.url), 'utf8');
    accountsCache = JSON.parse(raw);
  } catch {
    accountsCache = { accounts: [] }; // no labels yet: everything traces, nothing is TEAM by file
  }
  return accountsCache;
}

export function teamAddresses(accounts) {
  return new Set((accounts.accounts ?? []).map((a) => a.address.toLowerCase()));
}

// Funding trace (probe P19 method, corrected 2026-11-29 by the real run in
// ops/funding-trace.mjs + evidence/funding-trace.json).
// - PRIMARY is CometBFT tx_search: the REST endpoint
//   /cosmos/tx/v1beta1/txs returns code 13 "query cannot be empty" for
//   every query on this node, so a REST-only trace fails closed to UNTRACED
//   for every address. tx_search needs the whole query double-quoted AND
//   order_by JSON-quoted ("asc"), else HTTP 500 / -32602.
// - EVM value transfers route through the chain's EVM bridging account
//   qor1vqu8rska6swzdmnhf90zuv0xmelej4lqeejhp2 (0x603871c2..., 3,039 indexed
//   inbound transfers): deployer -> bridge -> recipient, same tx, same
//   amount. The naive first-transfer-event read returns the bridge for
//   every EVM-funded account — which would misclassify a TEAM-funded seat
//   as OUTSIDE. When the matched sender is the bridge, the true funder is
//   resolved one hop back inside the same tx (same-amount transfer into
//   the bridge); if that resolution fails, the trace fails (null).
// Returns { firstFunder, source } or null when the trace fails.
export const EVM_BRIDGE_QOR1 = 'qor1vqu8rska6swzdmnhf90zuv0xmelej4lqeejhp2';

const attr = (ev, key) => ev?.attributes?.find((a) => a.key === key)?.value ?? null;

/// @notice Pure parse of one tx_search result: the earliest tx's transfer
/// event to `recipientQor1`, with bridge sender flagged for resolution.
/// @returns { hash, height, sender, amount, action } or null.
export function parseFirstInbound(result, recipientQor1) {
  const txs = result?.txs ?? [];
  if (txs.length === 0) return null;
  const tx = txs[0];
  const events = tx?.tx_result?.events ?? [];
  const match = events.filter((e) => e.type === 'transfer').find((e) =>
    e.attributes.some((a) => a.key === 'recipient' && a.value === recipientQor1));
  if (!match) return null;
  const msg = events.find((e) => e.type === 'message' && e.attributes.some((a) => a.key === 'action'));
  return {
    hash: tx.hash,
    height: tx.height,
    sender: attr(match, 'sender'),
    amount: attr(match, 'amount'),
    action: attr(msg, 'action'),
  };
}

/// @notice Pure bridge resolution over a full tx's events: the sender of
/// the same-amount transfer INTO the bridge, or null.
export function resolveBridgeSender(fullTxEvents, amount) {
  const inbound = (fullTxEvents ?? []).filter((e) => e.type === 'transfer').find((e) =>
    e.attributes.some((a) => a.key === 'recipient' && a.value === EVM_BRIDGE_QOR1)
    && e.attributes.some((a) => a.key === 'amount' && a.value === amount));
  return inbound ? attr(inbound, 'sender') : null;
}

async function cometFirstInbound(recipientQor1) {
  const params = new URLSearchParams({
    query: `"transfer.recipient='${recipientQor1}'"`,
    order_by: '"asc"',
    page: '1',
    per_page: '1',
  });
  const res = await fetch(`${config.COMET_RPC_URL}/tx_search?${params.toString()}`);
  if (!res.ok) throw new Error(`CometBFT HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`CometBFT ${JSON.stringify(j.error).slice(0, 120)}`);
  const parsed = parseFirstInbound(j.result, recipientQor1);
  if (!parsed) return { firstFunder: null, source: 'cometbft-tx-search' };
  if (parsed.sender?.toLowerCase() === EVM_BRIDGE_QOR1) {
    // Resolve the bridge hop inside the same tx; full txs below the
    // node's lowest height (8,790,799) are pruned and cannot be resolved.
    const full = await restGet(`/cosmos/tx/v1beta1/txs/${parsed.hash}`);
    const trueSender = resolveBridgeSender(full?.tx_response?.events, parsed.amount);
    if (!trueSender) return null;
    return { firstFunder: trueSender.toLowerCase(), source: 'cometbft-tx-search+bridge-resolved', bridgeTx: parsed.hash };
  }
  return { firstFunder: (parsed.sender ?? '').toLowerCase() || null, source: 'cometbft-tx-search' };
}

export async function firstInbound(address) {
  // 0x -> qor1 with the backend's own pure-JS encoder (no SDK dep here);
  // the funder comes back as qor1 and is converted to 0x lowercase, so
  // classify() can compare it against the TEAM set (0x) and the sponsor.
  const { qor1From0x, qor1To0x } = await import('./health.mjs');
  const qor1 = qor1From0x(address);
  const to0x = (trace) => {
    if (!trace || !trace.firstFunder) return trace;
    try { return { ...trace, firstFunder: qor1To0x(trace.firstFunder).toLowerCase() }; } catch { return null; }
  };
  try {
    return to0x(await cometFirstInbound(qor1));
  } catch {
    // Fallback: REST tx search (known to 500 with code 13 on this node;
    // kept so a future node fix revives it without a code change).
  }
  const q = encodeURIComponent(`transfer.recipient='${qor1}'`);
  try {
    const j = await restGet(`/cosmos/tx/v1beta1/txs?events=${q}&order_by=ORDER_BY_ASC&limit=3`);
    const txs = j?.tx_responses ?? j?.txs ?? [];
    if (txs.length > 0) {
      const first = txs[0];
      const sender = first?.tx?.body?.messages?.[0]?.from_address
        ?? first?.tx?.body?.messages?.[0]?.sender ?? null;
      if (sender) return to0x({ firstFunder: sender.toLowerCase(), source: 'rest-tx-search' });
    }
    return { firstFunder: null, source: 'rest-tx-search' }; // no inbound tx found: genuinely fresh/self-funded path unknown
  } catch {
    return null; // trace failed -> UNTRACED
  }
}

export async function classify(address, ctx) {
  const lower = address.toLowerCase();
  if (ctx.team.has(lower)) return 'TEAM';
  const trace = await firstInbound(address);
  if (!trace) return 'UNTRACED';
  if (trace.firstFunder === null) return 'UNTRACED'; // no inbound history readable: do not guess
  if (config.SPONSOR_CONTRACT && trace.firstFunder === config.SPONSOR_CONTRACT.toLowerCase()) return 'SPONSORED';
  if (ctx.team.has(trace.firstFunder)) return 'TEAM-FUNDED';
  // Depth 2: funder's own first funder is TEAM.
  const trace2 = await firstInbound(trace.firstFunder);
  if (trace2 && trace2.firstFunder && ctx.team.has(trace2.firstFunder)) return 'TEAM-FUNDED';
  return 'OUTSIDE';
}

export function computeStatus(seats) {
  const teamSeats = seats.filter((s) => s.class === 'TEAM' || s.class === 'TEAM-FUNDED').length;
  const outsideSeats = seats.filter((s) => s.class === 'OUTSIDE').length;
  if (teamSeats <= 2 && outsideSeats >= 3) return 'INDEPENDENT';
  if (outsideSeats >= 1) return 'PARTIAL';
  return 'TEAM-HEAVY';
}

async function kemKeyHashOk(keeperQor1, pinnedHash) {
  try {
    const j = await restGet(`/qorechain/pqc/v1/kem/${keeperQor1}`);
    const b64 = j?.key?.public_key ?? j?.public_key ?? j?.key;
    if (!b64) return { ok: false, reason: 'no KEM key on chain' };
    const hash = keccak256(`0x${Buffer.from(b64, 'base64').toString('hex')}`);
    return { ok: hash.toLowerCase() === pinnedHash.toLowerCase(), hash };
  } catch (err) {
    return { ok: false, reason: `KEM read failed: ${String(err?.message ?? err).slice(0, 80)}` };
  }
}

// seatInfo() positional mapper (KeeperRegistry.sol:164-180):
// (keeper, kemKeyHash, refundTo, bond, activeFromEpoch, leaveEpoch, funder).
// viem 2.x readContract returns a BARE positional array even when the ABI
// outputs are named — named access (info.keeper) is undefined at runtime.
// Found live 2026-11-29: /api/seats reported all-EMPTY while
// occupiedCount(0)==4 on chain. Same trap as Views round() (roundFields).
export function seatFields(raw) {
  const [keeper, kemKeyHash, refundTo, bond, activeFromEpoch, leaveEpoch, funder] = raw;
  return { keeper, kemKeyHash, refundTo, bond, activeFromEpoch, leaveEpoch, funder };
}

export async function seatTable(instance = 'live') {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const registryAddr = instance === 'lab' ? config.REGISTRY_LAB : config.REGISTRY_LIVE;
  if (!registryAddr) throw Object.assign(new Error('registry not deployed for this instance'), { status: 503, code: 'ContractUnset' });
  const accounts = await loadAccounts();
  const ctx = { team: teamAddresses(accounts) };
  const c = { address: registryAddr, abi: REGISTRY_ABI };
  const head = Number(await publicClient.getBlockNumber());
  const epoch = Number(await publicClient.readContract({ ...c, functionName: 'epochOf', args: [BigInt(head)] }));
  const seats = [];
  for (let seat = 1; seat <= 5; seat++) {
    const info = seatFields(await publicClient.readContract({ ...c, functionName: 'seatInfo', args: [seat] }));
    const keeper = info.keeper;
    if (!keeper || keeper === '0x0000000000000000000000000000000000000000') {
      seats.push({ seat, keeper: null, class: 'EMPTY', bond: '0', kemKeyHash: null, kemPinOk: null, fundedBy: null, fundingGroup: null, activeFromEpoch: null, leaveEpoch: null });
      continue;
    }
    const cls = await classify(keeper, ctx);
    const trace = cls === 'UNTRACED' ? null : await firstInbound(keeper);
    // KEM pin check: keeper 0x -> qor1 bech32 is the same 20 bytes; REST takes qor1.
    // We read via the EVM-address form the REST layer accepts; on failure kemPinOk=false.
    const kem = await kemKeyHashOk(keeper, info.kemKeyHash).catch(() => ({ ok: false }));
    seats.push({
      seat, keeper,
      class: cls,
      bond: info.bond.toString(),
      kemKeyHash: info.kemKeyHash,
      kemPinOk: kem.ok,
      fundedBy: trace?.firstFunder ?? null,
      fundingGroup: trace?.firstFunder ?? null,
      activeFromEpoch: Number(info.activeFromEpoch),
      leaveEpoch: Number(info.leaveEpoch),
    });
  }
  const outsideSeats = seats.filter((s) => s.class === 'OUTSIDE');
  const groups = new Set(outsideSeats.map((s) => s.fundingGroup).filter(Boolean));
  const result = {
    network: 'diana-testnet', instance, asOfBlock: head, epoch,
    seats,
    counts: {
      outsideSeats: outsideSeats.length,
      independentFundingGroups: groups.size,
      teamSeats: seats.filter((s) => s.class === 'TEAM' || s.class === 'TEAM-FUNDED').length,
      occupiedSeats: seats.filter((s) => s.keeper).length,
    },
    // J1-02: computed from chain state, never typed. Launch = TEAM-HEAVY.
    independenceStatus: computeStatus(seats),
  };
  cache = { at: Date.now(), value: result };
  return result;
}
