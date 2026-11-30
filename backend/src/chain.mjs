// Rate-limited chain access (Spec 0.5 pitfalls 14-16).
// All Diana endpoints share ONE per-IP Cloudflare limit (error 1015):
//  - 150 ms minimum spacing between outbound calls (global mutex)
//  - retry with jitter (exponential backoff, max 4 retries)
//  - never poll faster than 3 s (callers enforce their own cadence)
//  - eth_getLogs ranges <= 5,000 blocks, halving on range errors
import { createPublicClient, createWalletClient, http } from 'viem';
import { defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { config } from './config.mjs';

export const diana = defineChain({
  id: 9800,
  name: 'QoreChain Diana',
  network: 'qorechain-diana',
  nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 },
  rpcUrls: { default: { http: [config.EVM_RPC_URL] } },
});

export const publicClient = createPublicClient({ chain: diana, transport: http(config.EVM_RPC_URL) });

let walletClient = null;
export function relayerWallet() {
  if (!config.RELAYER_SECP_KEY) return null;
  if (!walletClient) {
    const account = privateKeyToAccount(config.RELAYER_SECP_KEY);
    walletClient = createWalletClient({ chain: diana, transport: http(config.EVM_RPC_URL), account });
  }
  return walletClient;
}
export function relayerAddress() {
  if (!config.RELAYER_SECP_KEY) return null;
  return privateKeyToAccount(config.RELAYER_SECP_KEY).address;
}

// A house keeper's own EVM wallet, used only as a driver fallback when the
// relayer's window is not live (see pickDriverSender in relayer.mjs). The
// keeper's window allows the Astragal contracts, and openRound / closeAcks /
// finalize / settleAnchor are permissionless, so this sends the same calls.
const keeperWallets = new Map();
export function keeperWallet(name, secpKey) {
  if (!secpKey) return null;
  if (!keeperWallets.has(name)) {
    const account = privateKeyToAccount(secpKey);
    keeperWallets.set(name, createWalletClient({ chain: diana, transport: http(config.EVM_RPC_URL), account }));
  }
  return keeperWallets.get(name);
}

// --- shared spacing / retry -----------------------------------------------
let lastCallAt = 0;
async function spaceCalls() {
  const now = Date.now();
  const wait = 150 - (now - lastCallAt);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCallAt = Date.now();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (base) => base * (0.5 + Math.random());

export async function withRetry(fn, { retries = 4, baseMs = 500, label = 'chain-call' } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await spaceCalls();
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message ?? err);
      const retryable = /1015|429|rate|timeout|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);
      if (!retryable || attempt === retries) throw err;
      await sleep(jitter(baseMs * 2 ** attempt));
    }
  }
  throw lastErr ?? new Error(`${label} failed`);
}

// Raw JSON-RPC with the same spacing/retry (used for qor_* and eth_getLogs paging).
export async function rpcCall(method, params = []) {
  return withRetry(async () => {
    const res = await fetch(config.EVM_RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
    });
    if (!res.ok) throw new Error(`EVM RPC HTTP ${res.status}`);
    const json = await res.json();
    if (json.error) throw new Error(`EVM RPC ${json.error.code}: ${json.error.message}`);
    return json.result;
  }, { label: `rpc:${method}` });
}

// REST (CometBFT REST sends no CORS; server-side only here).
export async function restGet(path) {
  return withRetry(async () => {
    const res = await fetch(`${config.REST_URL}${path}`);
    if (!res.ok) throw new Error(`REST ${res.status} on ${path}`);
    return res.json();
  }, { label: `rest:${path}` });
}

export async function headBlock() {
  return Number(await rpcCall('eth_blockNumber', []));
}

// eth_getLogs with <= 5,000-block ranges, halving on range errors (pitfall 16).
export async function getLogsPaged({ address, topics, fromBlock, toBlock }) {
  const out = [];
  let from = BigInt(fromBlock);
  const to = BigInt(toBlock);
  let range = 5000n;
  while (from <= to) {
    let end = from + range - 1n;
    if (end > to) end = to;
    try {
      const logs = await rpcCall('eth_getLogs', [{ address, topics, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${end.toString(16)}` }]);
      out.push(...(logs ?? []));
      from = end + 1n;
    } catch (err) {
      if (/range|too large|exceed/i.test(String(err?.message ?? '')) && range > 1n) {
        range /= 2n;
        continue;
      }
      throw err;
    }
  }
  return out;
}

// Gas price: floor 0.1 uqor/gas; send legacy txs with gasPrice = rpc * 13/10 (pitfall 4).
export async function gasPrice13() {
  const p = await publicClient.getGasPrice();
  return (p * 13n) / 10n;
}
