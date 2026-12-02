// ops/record-readme-hashes.mjs — classify every 0x…64 hash in README.md against
// the chain and write evidence/proof-links/readme-hashes.json.
//   tx    : eth_getTransactionReceipt returned a receipt; status and block recorded
//   value : no receipt — a 32-byte value (round value, result, code hash), recorded
//           with the README line that names it so a reader can see what it is
// ops/reverify.mjs re-reads every tx here on each run (R3) and counts both
// lists as recorded for R16. Run: node ops/record-readme-hashes.mjs
import { readFile, writeFile } from 'node:fs/promises';

const EVM = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function rpc(method, params) {
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(EVM, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const j = await res.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    } catch (e) { if (i === 4) throw e; await sleep(400 * 2 ** i); }
  }
}

const readme = await readFile('README.md', 'utf8');
const lines = readme.split('\n');
const seen = new Map();
lines.forEach((line, n) => {
  for (const m of line.matchAll(/0x[0-9a-fA-F]{64}/g)) {
    const h = m[0].toLowerCase();
    if (!seen.has(h)) seen.set(h, { line: n + 1, context: line.replace(/\s+/g, ' ').slice(0, 160) });
  }
});
const txs = [];
const values = [];
for (const [hash, where] of seen) {
  const rc = await rpc('eth_getTransactionReceipt', [hash]);
  if (rc) txs.push({ hash, status: rc.status === '0x1' ? 1 : 0, block: Number(BigInt(rc.blockNumber)), readmeLine: where.line });
  else values.push({ hash, readmeLine: where.line, context: where.context });
  await sleep(120);
}
const out = {
  note: 'Every 0x…64 hash in README.md, classified against Diana (chain id 9800). txs are re-read by ops/reverify.mjs (R3) on every run.',
  generatedAt: new Date().toISOString(),
  txs,
  values,
};
await writeFile('evidence/proof-links/readme-hashes.json', JSON.stringify(out, null, 1) + '\n');
console.log(`${txs.length} txs (${txs.filter((t) => t.status === 0).length} reverted), ${values.length} values`);
