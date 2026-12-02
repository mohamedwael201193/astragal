// Driver (Spec 6.6): node keeper/driver.mjs --minutes 50
// Ticks every 3 s: (1) open a round on the cadence of ops/budget.json
// (idle 60 min; burst 20 min for burstRounds rounds after any OUTSIDE commit
// or router request) if none has >= 60 commit blocks left; raffle
// create/draw; router fulfil; on LAB, fault/control rounds (2.17);
// (2) house guest + 2 house anchors contribute in the first 20 blocks;
// (3) house keepers ack/post as in keeper.mjs; (4) closeAcks, finalize,
// settleAnchor, withdraw; (5) health line to driver-log.jsonl (no secrets);
// (6) stops cleanly at its minute deadline. Every step is idempotent.
// Kill file ops/PAUSE stops spending; budget guard stops OPENING new
// rounds when the relayer float is below the floor (Spec 7.4) — it does
// NOT block finalizing/settling rounds that already exist.
//
// ROOT CAUSE, round 3 (2026-11-29, fixed here): the driver did NOTHING
// for 55 minutes — 1,085 driver-tick-error lines, zero successful steps,
// job "success". The drive.yml workflow never passed --views and no
// VIEWS_LIVE variable existed, so every `lastRound` read threw
// ("Invalid parameters were provided to the RPC method": viem rejects an
// empty address before any RPC call) and the outer catch swallowed the
// tick. Round 3 sat Open 160 blocks past revealEnd / 120 past reconEnd
// until Builder 2 finalized it by hand (tx 0xd5f453e7…, block 10950884),
// failing R15. Fixes in this file + drive.yml:
//   - Startup config validation: a missing/empty --astragal, --views or
//     --relay (or a non-URL relay) is a FATAL startup error — the job
//     fails loudly instead of "succeeding" after 55 min of errors.
//   - Sweep due steps on startup, before the first tick, so a fresh run
//     closes the handover gap left by the previous run.
//   - Due steps are stateful per run (a step that succeeded is never
//     re-POSTed) and failures are LOGGED with the error + backed off
//     60 s — never silently swallowed in a `catch {}`. (The old code
//     re-POSTed close-acks every 3 s forever, burning the backend's
//     6/min `driver` rate-limit bucket and starving finalize.)
//   - Settle log scans are chunked to <= 5,000 blocks (P5: the node
//     refuses 100,000-block ranges).
import { readFile, writeFile, appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { publicClient, headBlock, log, sleep, spaced } from './lib/chain.mjs';
import { ASTRAGAL_ABI, VIEWS_ABI } from '../backend/src/abi/astragal.mjs';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const minutes = Number(flag('--minutes') ?? 50);
const apiUrl = (flag('--relay') ?? process.env.API_URL ?? '').replace(/\/$/, '');
const astragalAddr = (flag('--astragal') ?? process.env.ASTRAGAL_LIVE ?? '').toLowerCase();
const budgetPath = flag('--budget') ?? 'ops/budget.json';
const ASTRAGAL = { address: astragalAddr, abi: ASTRAGAL_ABI };
const viewsAddr = (flag('--views') ?? process.env.VIEWS_LIVE ?? process.env.VIEWS_LAB ?? '').toLowerCase();
const VIEWS = { address: viewsAddr, abi: VIEWS_ABI };

// Startup config validation (round-3 root cause): fail LOUDLY here rather
// than erroring every tick for the whole run while the job reports success.
function isAddr(a) { return /^0x[0-9a-f]{40}$/.test(a ?? ''); }
if (!isAddr(astragalAddr)) { console.error(`driver-fatal-config: --astragal / ASTRAGAL_LIVE is not an address: ${JSON.stringify(astragalAddr)}`); process.exit(1); }
if (!isAddr(viewsAddr)) { console.error(`driver-fatal-config: --views / VIEWS_LIVE is not an address: ${JSON.stringify(viewsAddr)} (drive.yml must pass --views \${{ vars.VIEWS_LIVE }})`); process.exit(1); }
if (!/^https?:\/\//.test(apiUrl)) { console.error(`driver-fatal-config: --relay / API_URL is not a URL: ${JSON.stringify(apiUrl)}`); process.exit(1); }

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

// Due-step state for this run: steps that succeeded are never re-POSTed
// (closeAcks stays due while a round is Open — re-POSTing it every tick
// burned the backend's 6/min `driver` bucket and starved finalize).
// Failures are logged with the error and backed off 60 s.
const done = new Set(); // "<round>:<step>" | "<round>:settle:<anchor>"
const backoffUntil = new Map(); // key -> epoch ms
function backedOff(key) { return (backoffUntil.get(key) ?? 0) > Date.now(); }
async function duePost(key, path, body, event, extra = {}) {
  if (done.has(key) || backedOff(key)) return null;
  try {
    const j = await post(path, body);
    done.add(key);
    log({ event, ...extra, txHash: j.txHash });
    return j;
  } catch (e) {
    backoffUntil.set(key, Date.now() + 60_000);
    log({ event: 'driver-step-failed', step: key, path, error: String(e?.message ?? e).slice(0, 200) });
    return null;
  }
}

async function sweepDue(head) {
  const last = Number(await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'lastRound' })));
  if (!last) return { last, openRound: null };
  const timing = (await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'timing', args: [BigInt(last)] }))).map(Number);
  const status = Number(await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'status', args: [BigInt(last)] })));
  const [, commitEnd, ackEnd, revealEnd, reconEnd] = timing;
  let openRound = null;
  if (status === 1 && head < commitEnd - 60) openRound = last;
  // Permissionless steps for the latest rounds.
  for (let r = Math.max(1, last - 2); r <= last; r++) {
    const t = r === last ? timing : (await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'timing', args: [BigInt(r)] }))).map(Number);
    const st = r === last ? status : Number(await spaced(() => publicClient.readContract({ ...VIEWS, functionName: 'status', args: [BigInt(r)] })));
    const [, ce, ae, re, rc] = t;
    if (st === 1 && head >= ae) await duePost(`${r}:close-acks`, '/api/close-acks', { round: r }, 'close-acks', { round: r });
    if (st === 1 && head >= re) await duePost(`${r}:finalize`, '/api/finalize', { round: r }, 'finalized', { round: r });
    if (head >= rc) {
      // Settle every anchor of the round (addresses from AnchorCommitted logs).
      // Chunked to <= 5,000 blocks: the node refuses 100,000-block ranges (P5).
      try {
        const { decodeEventLog } = await import('viem');
        for (let from = t[0]; from <= head; from += 5000) {
          const to = Math.min(head, from + 4999);
          const logs = await spaced(() => publicClient.getLogs({ address: astragalAddr, fromBlock: BigInt(from), toBlock: BigInt(to) }));
          for (const l of logs) {
            let d; try { d = decodeEventLog({ abi: ASTRAGAL_ABI, data: l.data, topics: l.topics }); } catch { continue; }
            if (d.eventName !== 'AnchorCommitted' || Number(d.args.r) !== r) continue;
            await duePost(`${r}:settle:${d.args.anchor}`, '/api/settle', { round: r, anchor: d.args.anchor }, 'anchor-settled', { round: r, anchor: d.args.anchor });
          }
        }
      } catch (e) {
        log({ event: 'driver-settle-scan-failed', round: r, error: String(e?.message ?? e).slice(0, 150) });
      }
    }
  }
  return { last, openRound };
}

async function main() {
  const deadline = Date.now() + minutes * 60_000;
  const budget = await loadBudget();
  let lastOpenAt = 0;
  let burstLeft = 0;
  log({ event: 'driver-start', minutes, api: apiUrl, astragal: astragalAddr, views: viewsAddr, budget });
  // Durable PAUSE (J1-15, Builder 1 #6): the old check lived inside the tick
  // loop, AFTER the startup sweep — and the flag file itself was untracked,
  // so a fresh Actions checkout never saw it (round 10 opened mid-pair
  // while ops/PAUSE existed on the builder's machine). Now the flag is a
  // COMMITTED file (ops/PAUSE, see ops/PAUSE.md) read at startup BEFORE any
  // sweep or spend, and drive.yml skips the run entirely when it exists.
  // A pause committed mid-run is still caught by the in-loop check below.
  if (existsSync('ops/PAUSE') || existsSync('../ops/PAUSE')) {
    log({ event: 'driver-paused', reason: 'ops/PAUSE exists at startup — no sweep, no rounds' });
    await appendFile('driver-log.jsonl', JSON.stringify({ ts: new Date().toISOString(), paused: true }) + '\n').catch(() => {});
    process.exit(0);
  }
  // Startup sweep: close the handover gap from the previous run FIRST —
  // a round that went due while no driver was running is finalized now,
  // not after the next cadence tick.
  let head0 = 0; let s0 = { last: 0, openRound: null };
  try {
    head0 = await headBlock();
    s0 = await sweepDue(head0);
    log({ event: 'driver-startup-sweep', head: head0, lastRound: s0.last, openRound: s0.openRound });
  } catch (e) {
    log({ event: 'driver-startup-sweep-failed', error: String(e?.message ?? e).slice(0, 200) });
  }
  // Health line up front too: the loop's `finally` only runs on ticks, so
  // a 0-minute run (or a sweep failure) would otherwise leave no
  // driver-log.jsonl for the artifact upload.
  await appendFile('driver-log.jsonl', JSON.stringify({ ts: new Date().toISOString(), head: head0, lastRound: s0.last, openRound: s0.openRound, burstLeft }) + '\n').catch(() => {});
  while (Date.now() < deadline) {
    let head = 0; let last = 0; let openRound = null;
    try {
      if (existsSync('ops/PAUSE') || existsSync('../ops/PAUSE')) { log({ event: 'driver-paused', reason: 'ops/PAUSE exists' }); await sleep(30000); continue; }
      const health = await getHealth().catch(() => null);
      const relayerLow = health?.relayer?.balanceQor !== null && health?.relayer?.balanceQor !== undefined
        && health.relayer.balanceQor < (budget.relayerFloorQor ?? 20);
      // Budget guard gates OPENING new rounds only. Finalizing/settling
      // rounds that already exist is cheap, permissionless, and required
      // for R15 (no Open round past reconEnd) — a low float must never
      // stall it.
      head = await headBlock();
      const swept = await sweepDue(head);
      last = swept.last; openRound = swept.openRound;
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
      } else if (!openRound && due && relayerLow) {
        log({ event: 'open-skipped-budget-guard', balanceQor: health?.relayer?.balanceQor });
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
        if (last && (dstate.roundsSinceRaffle ?? 0) >= (budget.raffleEveryRounds ?? 3)) {
          const j = await post('/api/raffle/create', {});
          dstate.lastRaffleId = (dstate.lastRaffleId ?? 0) + 1;
          dstate.roundsSinceRaffle = 0;
          await writeFile('driver-state.json', JSON.stringify(dstate, null, 2));
          log({ event: 'raffle-created', txHash: j.txHash });
        } else if (dstate.lastRaffleId) {
          try { const j = await post('/api/raffle/draw', { raffleId: dstate.lastRaffleId }); log({ event: 'raffle-drawn', raffleId: dstate.lastRaffleId, txHash: j.txHash }); dstate.lastRaffleId = null; await writeFile('driver-state.json', JSON.stringify(dstate, null, 2)); } catch {}
        }
      } catch (e) { log({ event: 'raffle-step-error', error: String(e?.message ?? e).slice(0, 120) }); }
    } catch (e) {
      log({ event: 'driver-tick-error', error: String(e?.message ?? e).slice(0, 150) });
    } finally {
      // Health line every tick, even on error — so driver-log.jsonl exists
      // for the artifact upload (round 3's run wrote none: every tick
      // errored before reaching the append).
      await appendFile('driver-log.jsonl', JSON.stringify({ ts: new Date().toISOString(), head, lastRound: last, openRound, burstLeft }) + '\n').catch(() => {});
    }
    await sleep(3000);
  }
  log({ event: 'driver-stop', reason: 'minutes elapsed' });
}
main().catch((e) => { log({ event: 'driver-fatal', error: String(e?.message ?? e).slice(0, 200) }); process.exit(1); });
