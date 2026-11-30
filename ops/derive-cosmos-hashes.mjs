// Derive the Cosmos tx hash for every EVM tx the site cites.
//
// Why: explore.qore.network /tx/ looks up COSMOS tx hashes only (it calls
// cosmos/tx/v1beta1/txs/<hash> on the selected network). An EVM hash can
// never resolve there — and the re-test's "different tx 9EC09492…" in block
// 10943817 IS our snap tx 0x22bceb…: same tx, Cosmos hash 9EC09492….
// The mapping is derived live, never hand-typed: receipt -> block ->
// Cosmos block txs -> sha256(raw tx bytes) -> cosmos/tx -> the
// ethereum_tx event's ethereumTxHash must equal the EVM hash.
//
// Usage: node ops/derive-cosmos-hashes.mjs [--out evidence/proof-links/cosmos-hashes.json]
// Exits non-zero if ANY cited tx fails to resolve (fail-closed).
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { glob } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVM_RPC = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const REST = process.env.REST_URL ?? 'https://api-testnet.qore.host';
const UA = { 'user-agent': 'Astragal-proof-check/1.0', accept: 'application/json' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    await sleep(160); // shared per-IP Cloudflare limit (chain.mjs: 150 ms spacing)
    try {
      const res = await fetch(url, { headers: UA });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 120)}`);
      return JSON.parse(text);
    } catch (e) { last = e; await sleep(400 * (i + 1)); }
  }
  throw last;
}
async function rpc(method, params) {
  await sleep(160);
  const res = await fetch(EVM_RPC, {
    method: 'POST', headers: { ...UA, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const d = await res.json();
  if (d.error) throw new Error(`RPC ${method}: ${JSON.stringify(d.error).slice(0, 200)}`);
  return d.result;
}

const isTxHash = (s) => typeof s === 'string' && /^0x[0-9a-fA-F]{64}$/.test(s);

async function collect() {
  const found = new Map(); // lower evm hash -> { sources:Set, block?:number }
  const add = (h, source, block) => {
    if (!isTxHash(h)) return;
    const k = h.toLowerCase();
    if (!found.has(k)) found.set(k, { sources: new Set(), block: undefined });
    found.get(k).sources.add(source);
    if (Number.isInteger(block)) found.get(k).block = block;
  };
  const snap = JSON.parse(await readFile(path.join(ROOT, 'frontend/src/data/snapshot.json'), 'utf8'));
  for (const s of snap.gap.snapTxs) add(s.tx, 'snapshot.json:gap.snapTxs', s.block);
  add(snap.gap.randProbeDeployTx, 'snapshot.json:gap.randProbeDeployTx', 10943816);
  const rounds = JSON.parse(await readFile(path.join(ROOT, 'frontend/src/data/rounds.json'), 'utf8'));
  for (const r of rounds.rounds) {
    for (const [k, v] of Object.entries(r.txs ?? {})) {
      add(v, `rounds.json:round${r.round}.txs.${k}`, k === 'finalize' ? r.finalizeBlock : k === 'open' ? r.openBlock : undefined);
    }
  }
  const lab = JSON.parse(await readFile(path.join(ROOT, 'frontend/src/data/lab.json'), 'utf8'));
  for (const row of lab.rows ?? []) add(row.txHash, `lab.json:${row.label}`, row.block);
  const dep = JSON.parse(await readFile(path.join(ROOT, 'frontend/src/data/deployments.json'), 'utf8'));
  const walkDep = (obj, prefix) => {
    for (const [k, v] of Object.entries(obj ?? {})) {
      if (v && typeof v === 'object') {
        if (isTxHash(v.deployTx)) add(v.deployTx, `${prefix}.${k}.deployTx`, v.block);
        walkDep(v, `${prefix}.${k}`);
      }
    }
  };
  walkDep(dep.contracts, 'deployments.json:contracts');
  walkDep(dep.lab?.contracts, 'deployments.json:lab.contracts');
  const globAll = (pat) => new Promise((res, rej) => glob(path.join(ROOT, pat), (e, m) => (e ? rej(e) : res(m))));
  const roundFiles = [...(await globAll('evidence/rounds/*.json')), ...(await globAll('evidence/rounds/previous-deployment/*.json'))];
  for (const f of roundFiles) {
    const d = JSON.parse(await readFile(f, 'utf8'));
    for (const [k, v] of Object.entries(d.txs ?? {})) add(v, `${path.basename(f)}:txs.${k}`, d.blocks?.[k]);
  }
  return [...found.entries()].map(([evm, v]) => ({ evm, sources: [...v.sources].sort(), block: v.block }));
}

async function deriveCosmos(evm, knownBlock) {
  const receipt = await rpc('eth_getTransactionReceipt', [evm]);
  if (!receipt) throw new Error('no receipt on Diana EVM RPC');
  const block = Number.parseInt(receipt.blockNumber, 16);
  if (knownBlock !== undefined && knownBlock !== block) {
    throw new Error(`recorded block ${knownBlock} != receipt block ${block}`);
  }
  const blk = await getJson(`${REST}/cosmos/base/tendermint/v1beta1/blocks/${block}`);
  const rawTxs = blk?.block?.data?.txs ?? [];
  for (const b64 of rawTxs) {
    const raw = Buffer.from(b64, 'base64');
    const cosmos = createHash('sha256').update(raw).digest('hex').toUpperCase();
    const tx = await getJson(`${REST}/cosmos/tx/v1beta1/txs/${cosmos}`);
    const evs = tx?.tx_response?.events ?? [];
    const match = evs.some((e) => e.type === 'ethereum_tx' &&
      (e.attributes ?? []).some((a) => a.key === 'ethereumTxHash' && String(a.value).toLowerCase() === evm));
    if (match) {
      if (String(tx.tx_response.txhash).toUpperCase() !== cosmos) throw new Error('cosmos hash mismatch');
      if (Number(tx.tx_response.height) !== block) throw new Error('cosmos height mismatch');
      return {
        evm, cosmos, block,
        status: receipt.status,
        from: receipt.from, to: receipt.to,
        explorerTxUrl: `https://explore.qore.network/tx/${cosmos}`,
        proofUrl: `https://astragal-api.onrender.com/api/proof/tx/${evm}`,
      };
    }
  }
  throw new Error(`no Cosmos tx in block ${block} carries ethereumTxHash ${evm} (${rawTxs.length} txs checked)`);
}

const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6)
  ?? 'evidence/proof-links/cosmos-hashes.json';
const list = await collect();
console.log(`cited EVM txs: ${list.length}`);
const entries = [];
const failures = [];
for (const { evm, sources, block } of list) {
  try {
    const e = await deriveCosmos(evm, block);
    entries.push({ ...e, sources });
    console.log(`OK   ${evm} block ${e.block} -> ${e.cosmos}`);
  } catch (err) {
    failures.push({ evm, sources, error: String(err?.message ?? err) });
    console.log(`FAIL ${evm} :: ${err?.message ?? err}`);
  }
}
const doc = {
  generatedAt: new Date().toISOString(),
  network: 'diana-testnet',
  chainId: 9800,
  method: 'eth_getTransactionReceipt -> cosmos block txs -> sha256(raw) -> cosmos/tx ethereum_tx event match (see ops/derive-cosmos-hashes.mjs)',
  explorerNote: 'Explorer /tx/ indexes Cosmos hashes only, on the network selected in the browser (default Mainnet, no testnet URL form). The explorerTxUrl below resolves only after switching the explorer to Testnet; the proofUrl resolves always.',
  entries,
  failures,
};
await mkdir(path.join(ROOT, 'evidence/proof-links'), { recursive: true });
await writeFile(path.join(ROOT, out), `${JSON.stringify(doc, null, 2)}\n`);
console.log(`wrote ${out}: ${entries.length} ok, ${failures.length} failed`);
if (failures.length) { console.error('FAILURES:', JSON.stringify(failures, null, 2)); process.exit(1); }
