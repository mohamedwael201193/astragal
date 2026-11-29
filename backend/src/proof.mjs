// Proof endpoints (Builder 1 #1, 2026-11-29): every proof link on the site
// resolves here, live, from the Diana chain.
//
// Root cause (evidence/proof-links/PROOF_LINKS.md): explore.qore.network
// /tx/ looks up COSMOS tx hashes only (cosmos/tx/v1beta1/txs/<hash> on the
// network selected in the browser), defaults to Mainnet, and has no testnet
// URL form — the network lives only in localStorage. An EVM hash can NEVER
// resolve there, and even a correct Diana Cosmos hash shows "Transaction
// not found" to a fresh visitor. The re-test's "different tx 9EC09492…"
// in block 10943817 IS our snap tx 0x22bceb… (same tx, Cosmos hash).
//
// So the site links to /api/proof/tx/<evm-hash> instead: this module reads
// the live receipt from the Diana EVM RPC, derives the Cosmos hash the
// same way ops/derive-cosmos-hashes.mjs does (receipt -> Cosmos block
// txs -> sha256(raw) -> ethereum_tx event match), and returns both hashes
// plus the explorer URL with an honest note about the Testnet switch.
// /api/proof/address/<0x> does the same for addresses (live code/balance,
// qor1 via health.mjs — the SDK-verified encoder, NOT keeper toQor1).
// Receipts are immutable: successful lookups are cached in-memory.
import { createHash } from 'node:crypto';
import { config } from './config.mjs';
import { withRetry } from './chain.mjs';
import { qor1From0x } from './health.mjs';
import { httpError } from './errors.mjs';

export const EXPLORER_TX_URL = (cosmosHash) => `https://explore.qore.network/tx/${cosmosHash.toUpperCase()}`;
export const EXPLORER_ADDR_URL = (address) => `https://explore.qore.network/address/${address}`;
export const EXPLORER_NOTE =
  'explore.qore.network defaults to Mainnet and its /tx/ page looks up Cosmos tx hashes only — ' +
  'it cannot resolve an EVM hash, and there is no testnet URL form (the network is a browser-local ' +
  'setting). Switch the explorer header to Testnet, then open the link above.';

const UA = { 'user-agent': 'Astragal-proof/1.0', accept: 'application/json' };
const isTxHash = (s) => typeof s === 'string' && /^0x[0-9a-fA-F]{64}$/.test(s);
const isAddress = (s) => typeof s === 'string' && /^0x[0-9a-fA-F]{40}$/.test(s);
const hexToInt = (h) => Number.parseInt(h, 16);
const hexToBig = (h) => BigInt(h);

async function evmRpc(method, params) {
  return withRetry(async () => {
    const res = await fetch(config.EVM_RPC_URL, {
      method: 'POST',
      headers: { ...UA, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`EVM RPC ${res.status}`);
    const d = JSON.parse(text);
    if (d.error) throw new Error(`EVM RPC ${method}: ${JSON.stringify(d.error).slice(0, 200)}`);
    return d.result;
  }, { label: `proof-rpc:${method}` });
}

async function restJson(path) {
  return withRetry(async () => {
    const res = await fetch(`${config.REST_URL}${path}`, { headers: UA });
    const text = await res.text();
    if (!res.ok) throw new Error(`REST ${res.status}`);
    return JSON.parse(text);
  }, { label: `proof-rest:${path}` });
}

/** Pure helper (unit-tested offline): does this Cosmos tx JSON carry the
 *  given EVM hash in an ethereum_tx event? */
export function matchCosmosTx(evmHash, cosmosTxJson) {
  const want = String(evmHash).toLowerCase();
  const evs = cosmosTxJson?.tx_response?.events ?? [];
  return evs.some((e) => e.type === 'ethereum_tx' &&
    (e.attributes ?? []).some((a) => a.key === 'ethereumTxHash' && String(a.value).toLowerCase() === want));
}

export async function deriveCosmosHash(evmHash, blockNumber) {
  const blk = await restJson(`/cosmos/base/tendermint/v1beta1/blocks/${blockNumber}`);
  const rawTxs = blk?.block?.data?.txs ?? [];
  for (const b64 of rawTxs) {
    const raw = Buffer.from(b64, 'base64');
    const cosmos = createHash('sha256').update(raw).digest('hex').toUpperCase();
    const tx = await restJson(`/cosmos/tx/v1beta1/txs/${cosmos}`);
    if (matchCosmosTx(evmHash, tx)) return cosmos;
  }
  return null;
}

const txCache = new Map(); // evmHash(lower) -> proof doc (receipts never change)
const addrCache = new Map(); // address(lower) -> proof doc (5 min TTL)

export function normalizeTxHash(input) {
  const h = String(input ?? '').trim();
  const bare = h.replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(bare)) throw httpError(400, 'BadHash', 'expected 0x + 64 hex chars');
  return `0x${bare.toLowerCase()}`;
}
export function normalizeAddress(input) {
  const a = String(input ?? '').trim();
  if (!isAddress(a)) throw httpError(400, 'BadAddress', 'expected 0x + 40 hex chars');
  return a.toLowerCase();
}

export async function proofTx(evmHashInput) {
  const evmHash = normalizeTxHash(evmHashInput);
  if (txCache.has(evmHash)) return txCache.get(evmHash);
  const [receipt, tx] = await Promise.all([
    evmRpc('eth_getTransactionReceipt', [evmHash]),
    evmRpc('eth_getTransactionByHash', [evmHash]),
  ]);
  if (!receipt || !tx) throw httpError(404, 'TxNotFound', `no receipt on Diana testnet for ${evmHash}`);
  const block = hexToInt(receipt.blockNumber);
  const cosmosHash = await deriveCosmosHash(evmHash, block);
  const doc = {
    ok: true,
    network: 'diana-testnet',
    chainId: 9800,
    evmHash,
    cosmosHash,
    block,
    blockHash: receipt.blockHash,
    status: receipt.status,
    from: receipt.from,
    to: receipt.to,
    value: tx.value,
    gasUsed: receipt.gasUsed,
    gasUsedDecimal: hexToBig(receipt.gasUsed).toString(),
    contractAddress: receipt.contractAddress,
    transactionIndex: hexToInt(receipt.transactionIndex),
    explorerTxUrl: cosmosHash ? EXPLORER_TX_URL(cosmosHash) : null,
    explorerNote: EXPLORER_NOTE,
    cosmosHashNote: cosmosHash
      ? 'Cosmos hash derived live from the chain (receipt block -> Cosmos block txs -> sha256 -> ethereum_tx event match).'
      : 'Cosmos hash could not be derived live (Cosmos REST unreachable for this block); the receipt above is still the proof.',
    tx,
    receipt,
  };
  txCache.set(evmHash, doc);
  return doc;
}

export async function proofAddress(addressInput) {
  const address = normalizeAddress(addressInput);
  const hit = addrCache.get(address);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.doc;
  const [code, balance, nonce] = await Promise.all([
    evmRpc('eth_getCode', [address, 'latest']),
    evmRpc('eth_getBalance', [address, 'latest']),
    evmRpc('eth_getTransactionCount', [address, 'latest']),
  ]);
  const qor1 = qor1From0x(address);
  let cosmosAccount = null;
  try {
    const acc = await restJson(`/cosmos/auth/v1beta1/accounts/${qor1}`);
    const base = acc?.account?.base_account ?? acc?.account ?? null;
    cosmosAccount = base
      ? { found: true, accountNumber: base.account_number ?? null, sequence: base.sequence ?? null }
      : { found: false, note: 'account object present but no base_account' };
  } catch {
    // A never-created account 404s here (no auth account until the
    // address first acts on chain) — the EVM code/balance above is
    // still the proof. Report, don't fail. (The RandProbe DOES have
    // one: testnet account 20723, sequence 1 — verified live 2026-11-29;
    // mainnet 404s for the same qor1, which is exactly why the explorer
    // address page also needs the Testnet switch.)
    cosmosAccount = { found: false, note: 'no Cosmos auth account for this address (expected for never-created accounts)' };
  }
  const doc = {
    ok: true,
    network: 'diana-testnet',
    chainId: 9800,
    address,
    qor1,
    isContract: code !== '0x',
    codeLength: code === '0x' ? 0 : (code.length - 2) / 2,
    balanceWei: balance,
    balanceQor: (Number(hexToBig(balance)) / 1e18).toString(),
    transactionCount: hexToInt(nonce),
    cosmosAccount,
    explorerAddressUrl: EXPLORER_ADDR_URL(address),
    explorerNote: EXPLORER_NOTE,
  };
  addrCache.set(address, { at: Date.now(), doc });
  return doc;
}
