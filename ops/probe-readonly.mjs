// Read-only probes P5 (log limits), P8 (log persistence), P25 (rate limits).
//   node ops/probe-readonly.mjs
// No txs, no spend. Writes evidence/probe-readonly.json.
import { createPublicClient, http } from 'viem';
import { writeFile } from 'node:fs/promises';

const RPC = 'https://evm-testnet.qore.host';
const CORE = '0x30bc333b19ad70d485ed7526443b0fb530980e37';
const RAND_PROBE = '0xa00d598526cacf9029d0d5e6fdab2c66f6fa5ca0';
const c = createPublicClient({ transport: http(RPC) });
const out = { ranAt: new Date().toISOString(), p5: {}, p8: {}, p25: {} };

// ---- P5: log limits ----
const head = await c.getBlockNumber();
out.head = head.toString();
// Logs emitted by the LIVE core over the round-2 span.
const r2logs = await c.getLogs({ address: CORE, fromBlock: 10949135n, toBlock: 10949332n });
out.p5.round2SpanLogs = { fromBlock: 10949135, toBlock: 10949332, count: r2logs.length };
// Logs per tx (receipts of the recorded round-2 txs).
for (const [label, hash] of [['openRound', '0x2820b8c312fda40416fd04ab0155c70e18cfdfe453957e80e665106d510f7565'], ['commitGuest', '0x62c37658a39a46067c5071a6be7e2b185f61d1106e10493e34c8d809a815fd6d'], ['revealGuest', '0xb270088f7b2e0ea95eeb6e93b33baa0f4c11987236b689b0e7c5e0c4e1645bf1'], ['finalize', '0x97532ce65e7b98ae31fac0e4f9bbb47b2c6d942159d86277ce718c6dc6d57eb8']]) {
  const rc = await c.getTransactionReceipt({ hash });
  out.p5[label] = { gasUsed: rc.gasUsed.toString(), logs: rc.logs.length, block: rc.blockNumber.toString() };
}
// 5,000-block range (the backend's getLogsPaged range).
const r5k = await c.getLogs({ address: CORE, fromBlock: 10945000n, toBlock: 10950000n });
out.p5.range5000 = { fromBlock: 10945000, toBlock: 10950000, count: r5k.length };
// 100,000-block range: does the node refuse?
try {
  const r100k = await c.getLogs({ address: CORE, fromBlock: 10850000n, toBlock: 10950000n });
  out.p5.range100k = { fromBlock: 10850000, toBlock: 10950000, count: r100k.length, error: null };
} catch (e) {
  out.p5.range100k = { fromBlock: 10850000, toBlock: 10950000, count: null, error: String(e?.message ?? e).slice(0, 200) };
}

// ---- P8: log persistence ----
// Re-read the P1 RandProbe snaps (blocks 10943817-19) and the round-2 logs.
const snaps = await c.getLogs({ address: RAND_PROBE, fromBlock: 10943817n, toBlock: 10943819n });
out.p8.randProbeSnaps = { fromBlock: 10943817, toBlock: 10943819, count: snaps.length, ageBlocks: (head - 10943819n).toString(), ageHoursApprox: Number(((head - 10943819n) * 143n) / 360000n).toFixed(1) };
const r2again = await c.getLogs({ address: CORE, fromBlock: 10949135n, toBlock: 10949332n });
out.p8.round2Reread = { count: r2again.length, ageBlocks: (head - 10949332n).toString() };
// Retention edge: query the node's lowest height window (full txs pruned
// below 8,790,799 per the REST error). Empty is expected (no Astragal
// contracts then); a non-error empty result is recorded as such.
try {
  const edge = await c.getLogs({ address: CORE, fromBlock: 8790799n, toBlock: 8790899n });
  out.p8.lowestHeightWindow = { fromBlock: 8790799, toBlock: 8790899, count: edge.length, error: null, note: 'empty is expected: the core did not exist then; this tests the call, not retention' };
} catch (e) {
  out.p8.lowestHeightWindow = { fromBlock: 8790799, toBlock: 8790899, count: null, error: String(e?.message ?? e).slice(0, 200) };
}

// ---- P25: rate limits (careful ramp, stop at first error, never >20 req/s) ----
async function burst(n, intervalMs) {
  const t0 = Date.now();
  const results = [];
  for (let i = 0; i < n; i++) {
    const s = Date.now();
    try {
      await c.getBlockNumber();
      results.push({ ok: true, ms: Date.now() - s });
    } catch (e) {
      results.push({ ok: false, ms: Date.now() - s, error: String(e?.message ?? e).slice(0, 120) });
      return { n, intervalMs, sent: i + 1, errors: 1, maxMs: Math.max(...results.map((r) => r.ms)), stoppedAtFirstError: true, wallMs: Date.now() - t0 };
    }
    const wait = intervalMs - (Date.now() - s);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  return { n, intervalMs, sent: n, errors: 0, maxMs: Math.max(...results.map((r) => r.ms)), stoppedAtFirstError: false, wallMs: Date.now() - t0 };
}
for (const [label, intervalMs] of [['5req/s', 200], ['10req/s', 100], ['15req/s', 67], ['20req/s', 50]]) {
  const r = await burst(10, intervalMs);
  out.p25[label] = r;
  console.log('P25', label, JSON.stringify(r));
  if (r.errors > 0) break;
}

await writeFile('evidence/probe-readonly.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify({ p5: out.p5, p8: out.p8 }, null, 2));
console.log('wrote evidence/probe-readonly.json');
