// Relayer EVM window renewal (Spec 6.3).
// node ops/window.mjs --blocks 17280 --txs 500 [--if-below 8000] [--force]
// ALWAYS passes the FULL target list (opening a window replaces the scope,
// pitfall 8). Reads the EVM nonce AFTER the window opens (pitfall 8).
// Hybrid-signed MsgOpenEVMWindow via @qorechain/sdk EthNativeSigner.
// Secrets: RELAYER_PQC_SEED from env or the secrets file (never printed).
import { readFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const blocks = Number(flag('--blocks') ?? 17280);
const txs = Number(flag('--txs') ?? 500);
const ifBelow = flag('--if-below') ? Number(flag('--if-below')) : null;
const force = args.includes('--force');
const REST = process.env.REST_URL ?? 'https://api-testnet.qore.host';
const EVM_RPC = process.env.EVM_RPC_URL ?? 'https://evm-testnet.qore.host';

// Full target list (up to 12, Spec 6.3). Filled from env; empty entries dropped.
// Renewal MUST pass the full list — never a partial one.
export const WINDOW_TARGETS = [
  process.env.ASTRAGAL_LIVE, process.env.REGISTRY_LIVE,
  process.env.ASTRAGAL_LAB, process.env.REGISTRY_LAB,
  process.env.RAFFLE_LIVE, process.env.RAFFLE_LAB,
  process.env.DICE_LIVE, process.env.DICE_LAB,
  process.env.ROUTER_LIVE, process.env.ROUTER_LAB,
  process.env.DRANDMIX_LIVE, process.env.SPONSOR_CONTRACT,
].filter(Boolean);

export async function currentWindow(qor1Addr) {
  const res = await fetch(`${REST}/qorechain/pqc/v1/evm_window/${qor1Addr}`);
  if (!res.ok) return null;
  return res.json();
}

async function main() {
  const relayerQor1 = process.env.RELAYER_QOR1;
  if (!relayerQor1) throw new Error('set RELAYER_QOR1 (qor1 address of the relayer account)');
  if (WINDOW_TARGETS.length === 0) throw new Error('no window targets configured (ASTRAGAL_LIVE etc.); refusing a partial/empty renewal');
  if (WINDOW_TARGETS.length > 16) throw new Error('window scope must be <= 16 targets');
  if (ifBelow !== null && !force) {
    const cur = await currentWindow(relayerQor1);
    const w = cur?.window ?? cur;
    const remaining = Number(w?.remaining_blocks ?? 0);
    const remainingTxs = Number(w?.remaining_txs ?? 0);
    const live = w && w.found !== false && remaining > 0;
    if (live && remaining >= ifBelow && remainingTxs >= 100) {
      console.log(JSON.stringify({ renewed: false, reason: 'window still healthy', remainingBlocks: remaining, remainingTxs }));
      return;
    }
  }
  // Hybrid-signed open: needs @qorechain/sdk (openEvmWindowMsg, EthNativeSigner)
  // and the relayer's ML-DSA seed (RELAYER_PQC_SEED / secrets file). The SDK
  // call is wired in Phase 4 after npm ci; until then this script refuses
  // rather than opening a wrong window.
  console.log(JSON.stringify({
    error: 'window open needs @qorechain/sdk EthNativeSigner + RELAYER_PQC_SEED (wire in Phase 4 after npm ci)',
    blocks, txs, targets: WINDOW_TARGETS.length,
  }));
  process.exit(2);
}
main().catch((e) => { console.error(JSON.stringify({ error: String(e?.message ?? e).slice(0, 200) })); process.exit(1); });
