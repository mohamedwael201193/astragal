// Relayer (Spec 6.1/6.3). Trust model, stated in README/THREAT_MODEL:
// - Holds exactly one secret: RELAYER_SECP_KEY (classical). No ML-DSA key.
// - Its EVM window is capped (txs, max value, blocks) and the backend only
//   relays calls to the Astragal contracts; the window itself has no target
//   allow-list. It cannot forge (ML-DSA verified on chain), cannot learn
//   unrevealed secrets, cannot move bonds.
// - Can delay/drop/spam inside the window. Self-relay is the fallback.
// Pipeline: simulate with eth_call first (422 on revert, nothing sent),
// then send legacy tx with explicit tight gas limit + gasPrice = rpc*13/10,
// wait for receipt. Nonce is read AFTER any window open (pitfall 8).
import { encodeFunctionData, decodeErrorResult } from 'viem';
import { config, hasRelayerKey } from './config.mjs';
import { publicClient, relayerWallet, gasPrice13, headBlock } from './chain.mjs';
import { decodeRevert, isWindowError, httpError } from './errors.mjs';
import { ASTRAGAL_ABI, VIEWS_ABI } from './abi/astragal.mjs';
import { RAFFLE_ABI, ROUTER_ABI, DICE_ABI, SPONSOR_ABI, REGISTRY_ABI } from './abi/others.mjs';

export const EXPLORER = 'https://explore.qore.network/tx/';
const ANCHOR_BOND_WEI = 200000000000000000n; // 0.2 QOR (LIVE); LAB uses 0.02 — set via env override below
export const anchorBondWei = () => BigInt(process.env.ANCHOR_BOND_WEI ?? ANCHOR_BOND_WEI);

const ABI_BY_TARGET = new Map();
export function abiFor(address, fallback = ASTRAGAL_ABI) {
  return ABI_BY_TARGET.get(address?.toLowerCase()) ?? fallback;
}
export function registerAbi(address, abi) {
  if (address) ABI_BY_TARGET.set(address.toLowerCase(), abi);
}
export function registerDefaultAbis() {
  registerAbi(config.ASTRAGAL_LIVE, ASTRAGAL_ABI);
  registerAbi(config.ASTRAGAL_LAB, ASTRAGAL_ABI);
  registerAbi(config.RAFFLE_LIVE, RAFFLE_ABI);
  registerAbi(config.RAFFLE_LAB, RAFFLE_ABI);
  registerAbi(config.ROUTER_LIVE, ROUTER_ABI);
  registerAbi(config.ROUTER_LAB, ROUTER_ABI);
  registerAbi(config.DICE_LIVE, DICE_ABI);
  registerAbi(config.DICE_LAB, DICE_ABI);
  registerAbi(config.SPONSOR_CONTRACT, SPONSOR_ABI);
}

// Simulate first; on revert throw a 422 with the decoded custom error.
export async function simulate({ address, abi, functionName, args, value = 0n }) {
  const wallet = relayerWallet();
  if (!wallet) throw httpError(503, 'RelayerUnavailable', 'relayer key not configured');
  try {
    await publicClient.simulateContract({
      address, abi, functionName, args, value,
      account: wallet.account, gasPrice: await gasPrice13(),
    });
  } catch (err) {
    if (isWindowError(err)) throw httpError(503, 'RelayerWindowUnavailable', 'EVM window closed or exhausted; self-relay or retry after renewal');
    const d = decodeRevert(err);
    const e = httpError(422, 'SimulationReverted', `simulation reverted: ${d.name}${d.selector ? ` (${d.selector})` : ''}`);
    e.decoded = d;
    throw e;
  }
}

export async function relay({ address, abi, functionName, args, value = 0n, gas }) {
  const wallet = relayerWallet();
  if (!wallet) throw httpError(503, 'RelayerUnavailable', 'relayer key not configured');
  await simulate({ address, abi, functionName, args, value });
  let hash;
  try {
    hash = await wallet.writeContract({
      address, abi, functionName, args, value,
      gas: BigInt(gas), gasPrice: await gasPrice13(), type: 'legacy',
    });
  } catch (err) {
    if (isWindowError(err)) throw httpError(503, 'RelayerWindowUnavailable', 'EVM window closed or exhausted; self-relay or retry after renewal');
    throw httpError(502, 'BroadcastFailed', String(err?.message ?? err).slice(0, 300));
  }
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') {
    throw httpError(502, 'MinedReverted', `tx ${hash} mined but reverted`);
  }
  return {
    ok: true, txHash: hash, status: 'success',
    blockNumber: Number(receipt.blockNumber), gasUsed: receipt.gasUsed.toString(),
    explorer: `${EXPLORER}${hash}`,
  };
}

export function decodeAbiError(err) {
  try {
    const data = err?.cause?.data ?? err?.data;
    if (typeof data === 'string' && data.startsWith('0x')) {
      const all = [...ASTRAGAL_ABI, ...VIEWS_ABI, ...REGISTRY_ABI, ...RAFFLE_ABI, ...ROUTER_ABI, ...DICE_ABI, ...SPONSOR_ABI];
      return decodeErrorResult({ abi: all, data });
    }
  } catch { /* fall through */ }
  return null;
}

// Window status via REST (Spec 6.3): GET /qorechain/pqc/v1/evm_window/<qor1>
import { restGet } from './chain.mjs';
export async function windowStatus(relayerQor1) {
  if (!relayerQor1) return { live: false, reason: 'no relayer address configured' };
  try {
    const j = await restGet(`/qorechain/pqc/v1/evm_window/${relayerQor1}`);
    const w = j?.window ?? j;
    if (!w || w.found === false) return { live: false, reason: 'no window found' };
    return {
      live: true,
      remainingBlocks: Number(w.remaining_blocks ?? w.remainingBlocks ?? 0),
      remainingTxs: Number(w.remaining_txs ?? w.remainingTxs ?? 0),
      remainingValueUqor: String(w.remaining_value ?? w.remainingValue ?? '0'),
      allowedTargets: w.allowed_targets ?? w.allowedTargets ?? [],
    };
  } catch (err) {
    return { live: false, reason: `window read failed: ${String(err?.message ?? err).slice(0, 120)}` };
  }
}

export async function relayerBalanceQor() {
  const wallet = relayerWallet();
  if (!wallet) return null;
  const bal = await publicClient.getBalance({ address: wallet.account.address });
  return Number(bal) / 1e18;
}

export { headBlock };
