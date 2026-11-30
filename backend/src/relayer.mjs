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
export async function simulate({ address, abi, functionName, args, value = 0n, account }) {
  const sender = account ?? relayerWallet()?.account;
  if (!sender) throw httpError(503, 'RelayerUnavailable', 'relayer key not configured');
  try {
    await publicClient.simulateContract({
      address, abi, functionName, args, value,
      account: sender, gasPrice: await gasPrice13(),
    });
  } catch (err) {
    if (isWindowError(err)) throw httpError(503, 'RelayerWindowUnavailable', 'EVM window closed or exhausted; self-relay or retry after renewal');
    const d = decodeRevert(err);
    const e = httpError(422, 'SimulationReverted', `simulation reverted: ${d.name}${d.selector ? ` (${d.selector})` : ''}`);
    e.decoded = d;
    throw e;
  }
}

// --- Driver sender selection -------------------------------------------------
// The relayer is preferred while its EVM window is live. When it is not, the
// same permissionless calls are sent from a house keeper's own EVM account,
// whose window allows the Astragal contracts. Why this exists (measured
// 2026-11-30): the driver's only sender used to be the relayer, the relayer
// window lasts ~17,280 blocks (~7 h), and the API holds the relayer's classical
// key only — a window open is a hybrid-signed cosmos tx — so a dead relayer
// window stopped rounds entirely and nothing in the service could renew it.
// This adds no secret: the keeper keys are already in KEEPER_SECRETS_JSON.
const fallbackSenders = [];
export function setFallbackSenders(list) {
  fallbackSenders.length = 0;
  fallbackSenders.push(...(list ?? []));
}
export function fallbackSenderNames() {
  return fallbackSenders.map((s) => s.name);
}

// Targets the keeper windows admit. The worker sets this to the same list the
// window keeper opens the windows with (core + registry); a keeper-sent call to
// anything else is refused by the chain at broadcast, so the driver refuses it
// here instead of burning a send.
const fallbackTargets = new Set();
export function setFallbackTargets(list) {
  fallbackTargets.clear();
  for (const a of list ?? []) if (a) fallbackTargets.add(String(a).toLowerCase());
}
export function fallbackTargetsList() { return [...fallbackTargets]; }

/**
 * Pure: why the driver may not send this call from a keeper account, or null.
 * `keeperFallback: false` marks a call that must never leave from a keeper:
 * on chain, `ack` skips its ML-DSA check when msg.sender is the seat's keeper
 * (Astragal.sol, `if (msg.sender != keeper) _requireSig(...)`), and the first
 * fallback sender IS keeperOf(9, 1), so a keeper-sent ack would accept an
 * unauthenticated payload. A keeper window also only admits the targets it was
 * opened for, so a raffle/dice/router/sponsor relay cannot use the fallback.
 */
export function driverRefusal(kind, keeperFallback, address) {
  if (kind !== 'keeper') return null;
  if (!keeperFallback) {
    return { code: 'RelayerWindowUnavailable', message: 'this call is relayer-only: a keeper-sent call would skip an on-chain authorisation check; retry once the relayer window is renewed' };
  }
  if (!fallbackTargets.has(String(address ?? '').toLowerCase())) {
    return { code: 'RelayerWindowUnavailable', message: `relayer window down and the keeper windows do not admit ${address}; this call needs the relayer` };
  }
  return null;
}

/** Pure: pick the sender kind from the window facts. Tested without a network. */
export function chooseDriverSender(relayerLive, keeperLives = []) {
  if (relayerLive) return { kind: 'relayer', name: 'relayer' };
  const k = keeperLives.find((x) => x.live && Number(x.remainingTxs ?? 0) > 0 && Number(x.remainingBlocks ?? 0) > 0);
  return k ? { kind: 'keeper', name: k.name } : null;
}

let senderPick = { at: 0, value: null };
export function resetDriverSender() { senderPick = { at: 0, value: null }; }

/** Resolve the wallet the driver should use now (30 s cache). */
export async function pickDriverSender({ maxAgeMs = 30_000 } = {}) {
  if (senderPick.value && Date.now() - senderPick.at < maxAgeMs) return senderPick.value;
  const { qor1From0x } = await import('./health.mjs');
  const relayer = relayerWallet();
  let relayerLive = false;
  if (relayer) {
    const w = await windowStatus(qor1From0x(relayer.account.address)).catch(() => ({ live: false }));
    relayerLive = Boolean(w?.live) && Number(w?.remainingTxs ?? 0) > 0 && Number(w?.remainingBlocks ?? 0) > 0;
  }
  const lives = [];
  for (const s of fallbackSenders) {
    const w = await windowStatus(qor1From0x(s.wallet.account.address)).catch(() => ({ live: false }));
    lives.push({ name: s.name, live: Boolean(w?.live), remainingBlocks: Number(w?.remainingBlocks ?? 0), remainingTxs: Number(w?.remainingTxs ?? 0) });
  }
  const pick = chooseDriverSender(relayerLive, lives);
  const wallet = pick?.kind === 'relayer' ? relayer : fallbackSenders.find((s) => s.name === pick?.name)?.wallet;
  const value = wallet ? { ...pick, wallet } : null;
  senderPick = { at: Date.now(), value };
  return value;
}

export async function relay({ address, abi, functionName, args, value = 0n, gas, keeperFallback = true }) {
  const sender = await pickDriverSender();
  if (!sender) throw httpError(503, 'RelayerUnavailable', 'no driver sender: relayer key not configured and no keeper window is live');
  const refusal = driverRefusal(sender.kind, keeperFallback, address);
  if (refusal) throw httpError(503, refusal.code, refusal.message);
  try {
    await simulate({ address, abi, functionName, args, value, account: sender.wallet.account });
  } catch (err) {
    // A pick is cached for 30 s; if this sender cannot even simulate, drop it so
    // the next attempt re-reads the windows instead of repeating a dead choice.
    resetDriverSender();
    throw err;
  }
  let hash;
  try {
    hash = await sender.wallet.writeContract({
      address, abi, functionName, args, value,
      gas: BigInt(gas), gasPrice: await gasPrice13(), type: 'legacy',
    });
  } catch (err) {
    resetDriverSender();
    if (isWindowError(err)) throw httpError(503, 'RelayerWindowUnavailable', 'EVM window closed or exhausted; self-relay or retry after renewal');
    throw httpError(502, 'BroadcastFailed', String(err?.message ?? err).slice(0, 300));
  }
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') {
    throw httpError(502, 'MinedReverted', `tx ${hash} mined but reverted`);
  }
  return {
    ok: true, txHash: hash, status: 'success', via: sender.name, sender: sender.wallet.account.address,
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
