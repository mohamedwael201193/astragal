// Key-less CORS proxy (Spec 6.2): browsers must go through us because only
// the EVM JSON-RPC sends CORS headers; CometBFT RPC and REST send none.
// Allowlisted paths only; broadcast_tx_sync included for key registration.
// No secrets are ever accepted or forwarded here.
import { config } from './config.mjs';
import { withRetry } from './chain.mjs';

const REST_PREFIXES = [
  '/cosmos/auth/v1beta1/accounts/',
  '/cosmos/bank/v1beta1/balances/',
  '/cosmos/tx/v1beta1/txs/',
  '/cosmos/base/tendermint/v1beta1/',
  '/qorechain/pqc/v1/',
  '/qorechain/pqc/v1/kem/',
];
const COMET_METHODS = new Set([
  'status', 'health', 'block', 'blockchain', 'tx', 'tx_search', 'broadcast_tx_sync',
  'broadcast_tx_commit', 'broadcast_tx_async', 'abci_query', 'validators', 'consensus_params',
]);

export function isAllowedRest(path) {
  return REST_PREFIXES.some((p) => path.startsWith(p));
}

export async function proxyRest(path, search = '') {
  if (!isAllowedRest(path)) {
    const e = new Error(`REST path not allowlisted: ${path}`);
    e.status = 400; e.code = 'ProxyPathNotAllowed';
    throw e;
  }
  return withRetry(async () => {
    const res = await fetch(`${config.REST_URL}${path}${search}`);
    const text = await res.text();
    if (!res.ok) throw new Error(`REST ${res.status}`);
    return { status: res.status, body: text, contentType: res.headers.get('content-type') ?? 'application/json' };
  }, { label: `proxy-rest:${path}` });
}

export async function proxyRpc(body) {
  const method = body?.method;
  if (typeof method !== 'string') {
    const e = new Error('missing JSON-RPC method'); e.status = 400; e.code = 'BadRequest'; throw e;
  }
  const target = method.startsWith('eth_') || method.startsWith('qor_') || method.startsWith('net_') || method.startsWith('web3_')
    ? config.EVM_RPC_URL
    : COMET_METHODS.has(method) ? config.COMET_RPC_URL : null;
  if (!target) {
    const e = new Error(`CometBFT method not allowlisted: ${method}`);
    e.status = 400; e.code = 'ProxyMethodNotAllowed';
    throw e;
  }
  return withRetry(async () => {
    const res = await fetch(target, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`RPC ${res.status}`);
    return { status: res.status, body: text, contentType: 'application/json' };
  }, { label: `proxy-rpc:${method}` });
}
