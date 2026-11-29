// P19 funding trace (real run, v2): first inbound native transfer per account.
// Method (probe P19): CometBFT tx_search is PRIMARY — it works on Diana.
// The REST endpoint /cosmos/tx/v1beta1/txs returns code 13 "query cannot be
// empty" for every query on this node (verified 2026-11-29, incl. a bare
// ?limit=2 call), so the REST path is recorded as FAILED, not silently
// skipped. Query: transfer.recipient='<qor1>' ORDER BY ASC, per_page=1
// (earliest indexed inbound). A tx can carry several transfer events (fees
// etc.); the funder is the sender of the transfer event whose recipient is
// the queried address. Depth 2: the first funder's own first funder.
// Caveat: tx_search only sees the node's indexed range; the earliest
// returned height is recorded, so a reader can see whether the trace
// reaches the account's creation. TEAM addresses classify TEAM by file
// regardless of trace (Spec 2.16).
//
// Usage: node ops/funding-trace.mjs [--out evidence/funding-trace.json]
// Read-only (GETs only). No secrets.
import { writeFile, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'keeper', 'package.json'));
const { hexToBech32 } = require('@qorechain/sdk');

const REST = 'https://api-testnet.qore.host';
const RPC = 'https://rpc-testnet.qore.host';
// EVM value transfers on Diana route through this intermediate account:
// deployer -> bridge -> recipient, same tx, same amount (verified on the
// keeper/guest/sponsor funding txs). The bridge is in 3,039 indexed inbound
// transfers — it is the chain's EVM bridging account, not a funder. A naive
// first-transfer-event trace returns the bridge for every EVM-funded
// account, which would misclassify a TEAM-funded seat as OUTSIDE.
const BRIDGE_QOR1 = 'qor1vqu8rska6swzdmnhf90zuv0xmelej4lqeejhp2';
const BRIDGE_HEX = '0x603871c2ddd41c26ee77495e2e31e6de7f9957e0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const OUT = outIdx >= 0 ? args[outIdx + 1] : 'evidence/funding-trace.json';

async function cometTxSearch(recipientQor1, perPage = 1) {
  const params = new URLSearchParams({
    // The whole query must be a double-quoted string, else the node 500s;
    // order_by must be JSON-quoted too ("asc"), else -32602 Invalid params.
    query: `"transfer.recipient='${recipientQor1}'"`,
    order_by: '"asc"',
    page: '1',
    per_page: String(perPage),
  });
  const res = await fetch(`${RPC}/tx_search?${params.toString()}`);
  if (!res.ok) throw new Error(`CometBFT HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`CometBFT ${JSON.stringify(j.error).slice(0, 160)}`);
  return j.result;
}

function parseEarliest(result, recipientQor1) {
  const total = result?.total_count ?? null;
  const txs = result?.txs ?? [];
  if (txs.length === 0) return { total, found: false };
  const tx = txs[0];
  const events = tx?.tx_result?.events ?? [];
  const transfers = events.filter((e) => e.type === 'transfer');
  const match = transfers.find((e) =>
    e.attributes.some((a) => a.key === 'recipient' && a.value === recipientQor1));
  const msg = events.find((e) => e.type === 'message' && e.attributes.some((a) => a.key === 'action'));
  const senderAttr = (ev) => ev?.attributes?.find((a) => a.key === 'sender')?.value ?? null;
  const amountAttr = (ev) => ev?.attributes?.find((a) => a.key === 'amount')?.value ?? null;
  return {
    total,
    found: true,
    hash: tx.hash,
    height: tx.height,
    firstFunder: match ? senderAttr(match) : null,
    amount: match ? amountAttr(match) : null,
    action: msg?.attributes?.find((a) => a.key === 'action')?.value ?? null,
    transferEvents: transfers.length,
  };
}

async function traceOne(address, label, role) {
  const qor1 = hexToBech32(address);
  const result = { address, qor1, label, role, comet: null, rest: null, verdict: null, firstFunder: null, firstFunderTx: null, firstFunderHeight: null, firstFunderAmount: null, firstFunderAction: null, totalInboundIndexed: null, bridgeHop: false, bridgeEvidence: null };
  try {
    const r = await cometTxSearch(qor1, 1);
    const p = parseEarliest(r, qor1);
    result.comet = { source: 'cometbft-tx-search', total_count: p.total, earliestHeight: p.found ? p.height : null, earliestHash: p.found ? p.hash : null, transferEventsInTx: p.transferEvents ?? null };
    result.totalInboundIndexed = p.total;
    if (p.found && p.firstFunder) {
      result.firstFunder = p.firstFunder.toLowerCase();
      result.firstFunderTx = p.hash;
      result.firstFunderHeight = p.height;
      result.firstFunderAmount = p.amount;
      result.firstFunderAction = p.action;
      result.verdict = 'TRACED';
      // Bridge resolution: if the matched sender is the EVM bridge, the
      // true funder is the sender of the same-amount transfer INTO the
      // bridge in the same tx (full tx readable for heights >= 8790799).
      if (result.firstFunder === BRIDGE_QOR1) {
        try {
          const full = await (await fetch(`${REST}/cosmos/tx/v1beta1/txs/${p.hash}`)).json();
          const evs = full?.tx_response?.events ?? [];
          const inbound = evs.filter((e) => e.type === 'transfer').find((e) =>
            e.attributes.some((a) => a.key === 'recipient' && a.value === BRIDGE_QOR1)
            && e.attributes.some((a) => a.key === 'amount' && a.value === p.amount));
          const sender = inbound?.attributes?.find((a) => a.key === 'sender')?.value ?? null;
          const msgType = full?.tx?.body?.messages?.[0]?.['@type'] ?? null;
          if (sender) {
            result.bridgeHop = true;
            result.bridgeEvidence = { bridge: BRIDGE_QOR1, bridgeHex: BRIDGE_HEX, inboundAmount: p.amount, msgType };
            result.firstFunder = sender.toLowerCase();
          } else {
            result.bridgeEvidence = { bridge: BRIDGE_QOR1, note: 'no same-amount inbound transfer to the bridge found in the full tx; funder left as the bridge (UNTRACED-grade)' };
            result.verdict = 'UNTRACED';
          }
        } catch (e) {
          result.bridgeEvidence = { bridge: BRIDGE_QOR1, error: `full-tx fetch failed: ${String(e?.message ?? e).slice(0, 100)}; funder left as the bridge (UNTRACED-grade)` };
          result.verdict = 'UNTRACED';
        }
      }
    } else {
      result.verdict = 'NO-INBOUND-INDEXED';
    }
  } catch (e) {
    result.comet = { source: 'cometbft-tx-search', error: String(e?.message ?? e).slice(0, 160) };
    result.verdict = 'UNTRACED';
  }
  await sleep(250);
  // REST path: attempted once per account, expected to fail (code 13).
  try {
    const q = encodeURIComponent(`transfer.recipient='${qor1}'`);
    const res = await fetch(`${REST}/cosmos/tx/v1beta1/txs?events=${q}&order_by=ORDER_BY_ASC&limit=1`);
    const j = await res.json();
    result.rest = { source: 'rest-tx-search', http: res.status, code: j?.code ?? null, message: (j?.message ?? '').slice(0, 120) };
  } catch (e) {
    result.rest = { source: 'rest-tx-search', error: String(e?.message ?? e).slice(0, 120) };
  }
  await sleep(250);
  return result;
}

const accounts = JSON.parse(await readFile(join(ROOT, 'ops', 'accounts.json'), 'utf8')).accounts;
const headRes = await fetch(`${REST}/cosmos/base/tendermint/v1beta1/blocks/latest`).then((r) => r.json()).catch(() => null);
const head = headRes?.block?.header?.height ?? null;

const traces = [];
for (const a of accounts) {
  const t = await traceOne(a.address, a.label, a.role);
  traces.push(t);
  console.log(`${t.role} ${t.address} -> ${t.verdict} firstFunder=${t.firstFunder} amount=${t.firstFunderAmount} tx=${t.firstFunderTx} height=${t.firstFunderHeight} totalIndexed=${t.totalInboundIndexed} bridgeHop=${t.bridgeHop}`);
}
// Depth 2: first funder of each traced first funder.
const funders = [...new Set(traces.map((t) => t.firstFunder).filter(Boolean))];
const depth2 = {};
for (const f of funders) {
  try {
    const r = await cometTxSearch(f, 1);
    const p = parseEarliest(r, f);
    const pruned = p.height !== null && Number(p.height) < 8790799;
    depth2[f] = { firstFunder: p.firstFunder ?? null, firstTx: p.found ? p.hash : null, firstHeight: p.height ?? null, amount: p.amount ?? null, totalIndexed: p.total, bridgePossible: pruned, note: pruned ? 'full tx pruned (lowest height 8790799): sender as-indexed, bridge hop cannot be resolved' : null };
  } catch (e) {
    depth2[f] = { error: String(e?.message ?? e).slice(0, 120) };
  }
  console.log(`depth2 ${f} -> firstFunder=${depth2[f].firstFunder} tx=${depth2[f].firstTx} height=${depth2[f].firstHeight}`);
  await sleep(250);
}

const out = {
  probe: 'P19',
  ranAt: new Date().toISOString(),
  headHeight: head,
  method: "CometBFT tx_search transfer.recipient='<qor1>' ORDER BY ASC per_page=1 (primary, works); REST /cosmos/tx/v1beta1/txs returns code 13 'query cannot be empty' on this node for every query (verified incl. bare ?limit=2), so REST is FAILED, not skipped.",
  caveat: 'tx_search sees only the node indexed range; earliest indexed height is recorded per account. A first inbound older than the index horizon would read as the earliest INDEXED inbound.',
  traces,
  depth2,
};
await writeFile(join(ROOT, OUT), JSON.stringify(out, null, 2));
console.log(`wrote ${OUT}`);
