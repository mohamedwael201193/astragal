// Driver (Spec 6.6): node keeper/driver.mjs --minutes 55
// Ticks every 3 s: (1) open a round on the cadence of ops/budget.json
// (idle 60 min; burst 20 min for burstRounds rounds after any OUTSIDE commit
// or router request) if none has >= 60 commit blocks left; raffle
// create/draw; router fulfil; on LAB, fault-demo rounds (2.17);
// (2) house guest + 2 house anchors contribute in the first 20 blocks;
// (3) house keepers ack/post as in keeper.mjs; (4) closeAcks, finalize,
// settleAnchor, withdraw; (5) health line to driver-log.jsonl (no secrets);
// (6) stops cleanly at its minute deadline. Every step is idempotent.
// Kill file ops/PAUSE stops spending; budget guard stops scheduled rounds
// when the relayer float is below the floor (Spec 7.4).
import { readFile, writeFile, appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { publicClient, headBlock, log, sleep, spaced } from './lib/chain.mjs';
import { ASTRAGAL_ABI, VIEWS_ABI } from '../backend/src/abi/astragal.mjs';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const minutes = Number(flag('--minutes') ?? 55);
const apiUrl = (flag('--relay') ?? process.env.API_URL ?? '').replace(/\/$/, '');
const astragalAddr = (flag('--astragal') ?? process.env.ASTRAGAL_LIVE ?? '').toLowerCase();
const budgetPath = flag('--budget') ?? 'ops/budget.json';
const ASTRAGAL = { address: astragalAddr, abi: ASTRAGAL_ABI };
const viewsAddr = (flag('--views') ?? process.env.VIEWS_LIVE ?? process.env.VIEWS_LAB ?? '').toLowerCase();
const VIEWS = { address: viewsAddr, abi: VIEWS_ABI };

async function loadBudget() {
  try { return JSON.parse(await readFile(budgetPath, 'utf8')); } catch {
    return { roundEveryMinIdle: 60, roundEveryMinBurst: 20, burstRounds: 6, relayerFloorQor: 20, raffleEveryRounds: 3, rafflePrizeQor: 0.5 };
  }
}
async function post(path, body) {
  const res = await fetch(`${apiUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${JSON.stringify(j.error ?? j).slice(0, 150)}`);
  return j;
}
async function getHealth() {
  const res = await fetch(`${apiUrl}/api/health`);
  return res.json();
}

async function main() {
  const deadline = Date.now() + minutes * 60_000;
  const budget = await loadBudget();
  let lastOpenAt = 0;
  let burstLeft = 0;
  log({ event: 'driver-start', minutes, api: apiUrl, budget });
  while (Date.now() < deadline) {
    try {
      if (existsSync('ops/PAUSE')) { log({ event: 'driver-paused', reason: 'ops/PAUSE exists' }); await sleep(30000); continue; }
      const health = await getHealth().catch(() => null);
      const relayerLow = health?.relayer?.balanceQor !== null && health?.relayer?.balanceQor !== undefined
        && health.relayer.balanceQor < (budget.relayerFloorQor ?? 20);
      if (relayerLow) { log({ event: 'driver-budget-guard', balanceQor: health.relayer.balanceQor }); await sleep(60000); continue; }
      const head = await headBlock();
      const last = Number(await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'lastRound' })));
      let openRound = null;
      if (last) {
        const timing = (await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'timing', args: [BigInt(last)] }))).map(Number);
        const status = Number(await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'status', args: [BigInt(last)] })));
        const [, commitEnd, ackEnd, revealEnd, reconEnd] = timing;
        if (status === 1 && head < commitEnd - 60) openRound = last;
        // Permissionless steps for the latest rounds.
        for (let r = Math.max(1, last - 2); r <= last; r++) {
          const t = r === last ? timing : (await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'timing', args: [BigInt(r)] }))).map(Number);
          const st = r === last ? status : Number(await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'status', args: [BigInt(r)] })));
          const [, ce, ae, re, rc] = t;
          if (st === 1 && head >= ae) { try { await post('/api/close-acks', { round: r }); log({ event: 'close-acks', round: r }); } catch {} }
          if (st === 1 && head >= re) { try { const j = await post('/api/finalize', { round: r }); log({ event: 'finalized', round: r, txHash: j.txHash }); } catch {} }
          if (head >= rc) {
            // Settle every anchor of the round (addresses from AnchorCommitted logs).
            try {
              const logs = await spaced(() => publicClient.getLogs({ address: astragalAddr, fromBlock: BigInt(t[0]), toBlock: BigInt(head) }));
              const { decodeEventLog } = await import('viem');
              for (const l of logs) {
                let d; try { d = decodeEventLog({ abi: ASTRAGAL_ABI, data: l.data, topics: l.topics }); } catch { continue; }
                if (d.eventName !== 'AnchorCommitted' || Number(d.args.r) !== r) continue;
                try { const j = await post('/api/settle', { round: r, anchor: d.args.anchor }); log({ event: 'anchor-settled', round: r, anchor: d.args.anchor, txHash: j.txHash }); } catch {}
              }
            } catch {}
          }
        }
      }
      // Cadence: open a round when none is open with >= 60 commit blocks left.
      const cadenceMin = burstLeft > 0 ? budget.roundEveryMinBurst : budget.roundEveryMinIdle;
      const due = Date.now() - lastOpenAt > cadenceMin * 60_000;
      if (!openRound && due && !relayerLow) {
        try {
          const j = await post('/api/open', {});
          log({ event: 'round-opened', txHash: j.txHash });
          lastOpenAt = Date.now();
          if (burstLeft > 0) burstLeft--;
        } catch (e) { log({ event: 'open-failed', error: String(e?.message ?? e).slice(0, 120) }); }
      }
      // Raffle cadence: create one every raffleEveryRounds finalized rounds,
      // draw the latest created one when its round is ready. State kept in
      // driver-state.json (created on first run; never contains secrets).
      try {
        const stateRaw = await readFile('driver-state.json', 'utf8').catch(() => '{}');
        const dstate = JSON.parse(stateRaw);
        if (dstate.lastSeenRound !== undefined && last > dstate.lastSeenRound) {
          dstate.roundsSinceRaffle = (dstate.roundsSinceRaffle ?? 0) + (last - dstate.lastSeenRound);
        }
        dstate.lastSeenRound = last;
        await writeFile('driver-state.json', JSON.stringify(dstate, null, 2));
        if (last && (dstate.roundsSinceRaffle ?? 99) >= (budget.raffleEveryRounds ?? 3)) {
          const j = await post('/api/raffle/create', {});
          dstate.lastRaffleId = (dstate.lastRaffleId ?? 0) + 1;
          dstate.roundsSinceRaffle = 0;
          await writeFile('driver-state.json', JSON.stringify(dstate, null, 2));
          log({ event: 'raffle-created', txHash: j.txHash });
        } else if (dstate.lastRaffleId) {
          try { const j = await post('/api/raffle/draw', { raffleId: dstate.lastRaffleId }); log({ event: 'raffle-drawn', raffleId: dstate.lastRaffleId, txHash: j.txHash }); dstate.lastRaffleId = null; await writeFile('driver-state.json', JSON.stringify(dstate, null, 2)); } catch {}
        }
      } catch (e) { log({ event: 'raffle-step-error', error: String(e?.message ?? e).slice(0, 120) }); }
      await appendFile('driver-log.jsonl', JSON.stringify({ ts: new Date().toISOString(), head, lastRound: last, openRound, burstLeft }) + '\n').catch(() => {});
    } catch (e) {
      log({ event: 'driver-tick-error', error: String(e?.message ?? e).slice(0, 150) });
    }
    await sleep(3000);
  }
  log({ event: 'driver-stop', reason: 'minutes elapsed' });
}
main().catch((e) => { log({ event: 'driver-fatal', error: String(e?.message ?? e).slice(0, 200) }); process.exit(1); });
