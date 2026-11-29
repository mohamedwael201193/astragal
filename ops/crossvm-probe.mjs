// P3 hybrid-lane probe (2026-11-29): one MsgCrossVMCall to RandProbe.snap().
//   node ops/crossvm-probe.mjs
// Questions: do the callee's events appear in eth_getLogs? What is
// msg.sender inside the callee? Can value be carried? Expected FAIL per
// the plan (pitfall 16: cross-VM EVM logs absent from eth_getLogs; no
// value on cross-VM calls; targets governance-allowlisted).
// The call is a hybrid-signed Cosmos tx from the deployer (same pattern
// as ops/window.mjs). After broadcast: fetch the Cosmos tx (code, events,
// MsgCrossVMCallResponse), then eth_getLogs for the RandProbe address over
// the inclusion block. Writes evidence/crossvm-probe.json.
// Cost: one Cosmos tx fee (~0.15 QOR if included; 0 if rejected pre-broadcast).
// Seed: read in-process only, never printed.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'contracts', 'package.json'));
const { createPublicClient, http, encodeFunctionData } = require('viem');
const {
  EthNativeSigner, deriveUnifiedAccount, hexToBech32,
  recommendedGasPriceUqor, calculateFee, msg,
} = require('@qorechain/sdk');

const REST = 'https://api-testnet.qore.host';
const RPC = 'https://evm-testnet.qore.host';
const CHAIN_ID = 'qorechain-diana';
const RAND_PROBE = '0xa00d598526cacf9029d0d5e6fdab2c66f6fa5ca0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, init) {
  const res = await fetch(url, init);
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}: ${JSON.stringify(j).slice(0, 300)}`);
  return j;
}

function restBroadcaster(rest) {
  return {
    async broadcastTx(txBytes) {
      const j = await fetchJson(`${rest}/cosmos/tx/v1beta1/txs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tx_bytes: Buffer.from(txBytes).toString('base64'), mode: 'BROADCAST_MODE_SYNC' }),
      });
      const tr = j.tx_response ?? {};
      return { code: Number(tr.code ?? 0), transactionHash: tr.txhash ?? '', height: Number(tr.height ?? 0), gasUsed: BigInt(tr.gas_used ?? 0), gasWanted: BigInt(tr.gas_wanted ?? 0), rawLog: tr.raw_log ?? '' };
    },
  };
}

const raw = await readFile(join(process.env.HOME ?? '', 'workspace', 'user', 'files', 'env-abd70884.txt'), 'utf8');
const line = raw.split('\n').map((l) => l.replace(/\r$/, '')).find((l) => l.startsWith('seed='));
const account = await deriveUnifiedAccount(line.slice('seed='.length).trim());
const senderQor1 = hexToBech32(account.evm, 'qor');
const auth = await fetchJson(`${REST}/cosmos/auth/v1beta1/accounts/${senderQor1}`);
const accountNumber = BigInt(auth.account?.account_number ?? '0');
const sequence = BigInt(auth.account?.sequence ?? '0');
const gasPrice = await recommendedGasPriceUqor({ rest: REST });
const fee = calculateFee(1_000_000, `${gasPrice}uqor`);
const snapCalldata = encodeFunctionData({ abi: [{ type: 'function', name: 'snap', stateMutability: 'nonpayable', inputs: [], outputs: [] }], functionName: 'snap' });
const call = msg.crossvm.crossVmCall({
  sender: senderQor1,
  sourceVm: 'evm',
  targetVm: 'evm',
  targetContract: RAND_PROBE,
  payload: new Uint8Array(Buffer.from(snapCalldata.slice(2), 'hex')),
  funds: [],
  async: false,
  asyncGasLimit: '0',
  asyncMaxFactor: '0',
});
console.log('broadcasting MsgCrossVMCall snap() to', RAND_PROBE);
const signer = new EthNativeSigner(account, { rest: REST });
let broadcast;
try {
  broadcast = await signer.signAndBroadcast(restBroadcaster(REST), { chainId: CHAIN_ID, messages: [call], fee, accountNumber, sequence, memo: 'astragal P3 probe' });
} catch (e) {
  broadcast = { error: String(e?.message ?? e).slice(0, 500) };
}
account.pqc.secretKey.fill(0);
console.log('broadcast:', JSON.stringify(broadcast, (_, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 600));

// Wait for inclusion, then read the Cosmos tx + eth_getLogs.
let tx = null;
if (broadcast.transactionHash && broadcast.code === 0) {
  for (let i = 0; i < 20; i++) {
    await sleep(3000);
    try {
      const j = await fetchJson(`${REST}/cosmos/tx/v1beta1/txs/${broadcast.transactionHash}`);
      if (j.tx_response?.height && Number(j.tx_response.height) > 0) { tx = j; break; }
    } catch { /* not indexed yet */ }
  }
}
const out = { probe: 'P3', ranAt: new Date().toISOString(), target: RAND_PROBE, snapCalldata, broadcast, tx: null, ethGetLogs: null };
if (tx) {
  const r = tx.tx_response;
  out.tx = { hash: broadcast.transactionHash, height: r.height, code: r.code, gasUsed: r.gas_used, fee: tx.tx?.auth_info?.fee, eventTypes: [...new Set((r.events ?? []).map((e) => e.type))], rawLog: (r.raw_log ?? '').slice(0, 500) };
  console.log('tx:', JSON.stringify(out.tx).slice(0, 800));
  // eth_getLogs for the RandProbe over the inclusion block (+/- 2).
  const c = createPublicClient({ transport: http(RPC) });
  const from = BigInt(Number(r.height) - 2);
  const to = BigInt(Number(r.height) + 2);
  const logs = await c.getLogs({ address: RAND_PROBE, fromBlock: from, toBlock: to });
  out.ethGetLogs = { fromBlock: from.toString(), toBlock: to.toString(), count: logs.length, logs: logs.map((l) => ({ blockNumber: l.blockNumber.toString(), transactionHash: l.transactionHash, topics: l.topics })) };
  console.log('eth_getLogs count:', logs.length);
}
await writeFile(join(ROOT, 'evidence', 'crossvm-probe.json'), JSON.stringify(out, null, 2));
console.log('wrote evidence/crossvm-probe.json');
