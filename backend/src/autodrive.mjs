// Always-on round driver inside the backend (replaces "someone must run keeper/driver.mjs").
// Every DRIVE_TICK_S seconds: (1) closeAcks / finalize the latest round when the contract
// accepts it (a simulation gate, so a too-early call costs nothing); (2) open a new round when
// the latest round is past its commit window and DRIVE_IDLE_MIN minutes have passed since it
// opened. Cost cap: at most DRIVE_MAX_PER_DAY opens per UTC day, and nothing is sent while the
// relayer balance is below RELAYER_LOW_BALANCE_QOR. Kill switch: AUTO_DRIVE != '1' or DRIVE_PAUSED=1.
// No secrets are logged.
import { backingOff, isRateLimit, noteRateLimit, noteSuccess } from './backoff.mjs';
import { config } from './config.mjs';
import { publicClient, headBlock } from './chain.mjs';
import { relay, relayerBalanceQor } from './relayer.mjs';
import { contractFor, viewsFor } from './round.mjs';

const BLOCK_S = 1.5; // measured Diana block time
const state = { day: '', opens: 0, lastTry: new Map(), lastLog: 0 };

function log(event, extra = {}) {
  console.log(JSON.stringify({ service: 'astragal-autodrive', event, ...extra }));
}

function throttled(key, ms) {
  const now = Date.now();
  if (now - (state.lastTry.get(key) ?? 0) < ms) return true;
  state.lastTry.set(key, now);
  return false;
}

async function step(name, fn) {
  try {
    const r = await fn();
    log(name, { txHash: r.txHash, block: r.blockNumber });
    return true;
  } catch (err) {
    // 422 SimulationReverted = the contract says "not yet" (or already done): expected, quiet.
    if (err?.status !== 422) log(`${name}-error`, { status: err?.status, code: err?.code, msg: String(err?.message ?? err).slice(0, 160) });
    return false;
  }
}

export async function driveOnce() {
  const core = contractFor('live');
  const views = viewsFor('live');
  if (!core || !views) return;
  const today = new Date().toISOString().slice(0, 10);
  if (state.day !== today) { state.day = today; state.opens = 0; }

  const [lastRaw, head] = await Promise.all([
    publicClient.readContract({ ...views, functionName: 'lastRound' }),
    headBlock(),
  ]);
  const last = Number(lastRaw);
  const idleBlocks = Math.round((Number(config.DRIVE_IDLE_MIN) * 60) / BLOCK_S);
  let openBlock = 0;
  let commitEnd = 0;
  let status = 0;
  let acksClosed = true;
  if (last > 0) {
    const [raw, timing] = await Promise.all([
      publicClient.readContract({ ...views, functionName: 'round', args: [BigInt(last)] }),
      publicClient.readContract({ ...views, functionName: 'timing', args: [BigInt(last)] }),
    ]);
    // Views.round() returns unnamed values: openBlock, epoch, status, ..., acksClosed at index 8.
    openBlock = Number(raw[0]); status = Number(raw[2]); acksClosed = Boolean(raw[8]);
    commitEnd = Number(timing[1]);
  }

  if (last > 0 && status === 1) {
    if (!acksClosed && !throttled(`close:${last}`, 12_000)) {
      await step('close-acks', () => relay({ address: core.address, abi: core.abi, functionName: 'closeAcks', args: [BigInt(last)], gas: config.GAS_CLOSE_ACKS }));
    }
    if (!throttled(`final:${last}`, 12_000)) {
      await step('finalize', () => relay({ address: core.address, abi: core.abi, functionName: 'finalize', args: [BigInt(last)], gas: config.GAS_FINALIZE }));
    }
  }

  const stillOpen = last > 0 && status === 1;
  const commitOver = head >= commitEnd - 60; // fewer than 60 commit blocks left (or over)
  const idleOver = last === 0 || head - openBlock >= idleBlocks;
  if (!stillOpen || (commitOver && idleOver)) {
    if (!idleOver && last > 0) return;
    if (state.opens >= Number(config.DRIVE_MAX_PER_DAY)) return;
    const bal = await relayerBalanceQor();
    if (bal === null || bal < Number(config.RELAYER_LOW_BALANCE_QOR)) return;
    if (throttled('open', 30_000)) return;
    if (await step('open-round', () => relay({ address: core.address, abi: core.abi, functionName: 'openRound', args: [], gas: config.GAS_OPEN }))) state.opens += 1;
  }
}

export function startAutoDrive() {
  if (config.AUTO_DRIVE !== '1' || config.DRIVE_PAUSED === '1') {
    log('disabled', { AUTO_DRIVE: config.AUTO_DRIVE, DRIVE_PAUSED: config.DRIVE_PAUSED });
    return;
  }
  log('started', { idleMin: Number(config.DRIVE_IDLE_MIN), maxPerDay: Number(config.DRIVE_MAX_PER_DAY), tickS: Number(config.DRIVE_TICK_S) });
  let busy = false;
  setInterval(async () => {
    if (busy || config.DRIVE_PAUSED === '1' || backingOff()) return;
    busy = true;
    try { await driveOnce(); noteSuccess(); } catch (err) {
      if (isRateLimit(err)) log('tick-rate-limited', { backoffMs: noteRateLimit() });
      else log('tick-error', { msg: String(err?.message ?? err).slice(0, 160) });
    } finally { busy = false; }
  }, Number(config.DRIVE_TICK_S) * 1000).unref?.();
}
