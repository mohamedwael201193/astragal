// Astragal backend — plain Node 20 HTTP server (Render web service).
// Spec 6.2 endpoints. No framework: one file of routing over the modules.
// Every JSON response carries network: "diana-testnet".
// Request bodies are NEVER logged (reveal bodies contain secrets).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { config, relayEnabled, sponsorEnabled, allowedOrigins, hasRelayerKey } from './config.mjs';
import { rateLimit, clientIp, limitMessage } from './ratelimit.mjs';
import { parseBody, commitGuestBody, commitAnchorBody, revealGuestBody, revealAnchorBody, ackBody, shareBody, reconstructBody, sponsorBody, raffleEnterBody, dicePlayBody, fulfilBody, idBody } from './validate.mjs';
import { errorBody, httpError } from './errors.mjs';
import { relay, anchorBondWei, registerDefaultAbis } from './relayer.mjs';
import { createJob, getJob, jobPublic, runRelayJob } from './jobs.mjs';
import { publicClient, headBlock } from './chain.mjs';
import { ASTRAGAL_ABI } from './abi/astragal.mjs';
import { RAFFLE_ABI, ROUTER_ABI, DICE_ABI, SPONSOR_ABI } from './abi/others.mjs';
import { roundSnapshot, latestRounds, roundLogs, envelopesFor, contractFor, viewsFor } from './round.mjs';
import { seatTable } from './seats.mjs';
import { proxyRest, proxyRpc } from './proxy.mjs';
import { archiveRound, readArchive } from './archive.mjs';
import { proofTx, proofAddress } from './proof.mjs';
import { health } from './health.mjs';
import { checkOpenAllowed, isWorkerUp, acquireOpen, releaseOpen } from './opengate.mjs';
import { startAutoDrive } from './autodrive.mjs';
import { startWorker } from './worker.mjs';
import { valueOf, xorTerms, termOf } from './proto.mjs';

registerDefaultAbis();

const SPONSORED_PER_ROUND = 20;
const JUDGE_RESERVE = 4;
const sponsoredCounts = new Map(); // round -> { total, judge }

function send(res, status, obj, cacheControl) {
  const body = JSON.stringify({ network: 'diana-testnet', ...obj });
  const headers = { 'content-type': 'application/json' };
  // Instant-navigation rule (user standing order 2026-11-29): the frontend
  // prefetches/caches route data, so cacheable GETs carry Cache-Control
  // and stable shapes. Live data gets short max-age + SWR, never a
  // spinner-forcing no-store; /api/health is the only no-cache read.
  if (cacheControl) headers['cache-control'] = cacheControl;
  res.writeHead(status, headers);
  res.end(body);
}
const CACHE_ROUND = 'public, max-age=5, stale-while-revalidate=25'; // server TTL 30 s
const CACHE_SEATS = 'public, max-age=60, stale-while-revalidate=240'; // server TTL 5 min
const CACHE_ARCHIVE = 'public, max-age=3600, immutable'; // finalized rounds never change
const CACHE_MIRROR = 'public, max-age=10, stale-while-revalidate=50';
const CACHE_NONE = 'no-cache';
function cors(req, res) {
  const origin = req.headers.origin;
  const allowed = allowedOrigins();
  if (origin && (allowed.length === 0 || allowed.includes(origin))) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'origin');
  }
  res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type');
}
async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function needRelay() {
  if (!relayEnabled()) throw httpError(503, 'RelayDisabled', 'relaying disabled by kill switch');
  if (!hasRelayerKey()) throw httpError(503, 'RelayerUnavailable', 'relayer key not configured');
}
function checkLimit(res, kind, ip) {
  const r = rateLimit(kind, ip);
  if (!r.allowed) {
    const retryAfterSec = Math.max(1, Math.ceil((r.resetAt - Date.now()) / 1000));
    res.setHeader('retry-after', String(retryAfterSec));
    send(res, 429, { ok: false, error: { code: 'RateLimited', message: limitMessage(kind, r), retryAfterSec, limit: r.limit, resetAt: new Date(r.resetAt).toISOString() } });
    return false;
  }
  return true;
}
function contractOr503(instance) {
  const c = contractFor(instance);
  if (!c) throw httpError(503, 'ContractUnset', `Astragal contract not configured for ${instance}`);
  return c;
}

// One /api/open at a time: set before the gate reads, cleared in finally, so two concurrent calls cannot both pass the gate.

const server = createServer(async (req, res) => {
  // Server-Timing: in-app handler milliseconds, so the parent can separate
  // backend time from network time (this VM's egress to onrender/vercel
  // measures 2-5 s TTFB for ANY host, including a bare 404 — the app's own
  // time is what the instant-navigation rule actually governs).
  const t0 = Date.now();
  const origWriteHead = res.writeHead.bind(res);
  res.writeHead = (status, headers) => origWriteHead(status, { ...(headers ?? {}), 'server-timing': `app;dur=${Date.now() - t0}` });
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const ip = clientIp(req);
  const path = url.pathname;
  try {
    // ---- reverify script -------------------------------------------------
    // review J1-08: /ops/reverify.mjs must be SERVED as the
    // script, not the SPA fallback. The frontend copy
    // (frontend/public/ops/reverify.mjs) is Builder 3's and uncommitted, so
    // the Vercel site still returns SPA HTML for it. The backend serves the
    // same file straight from the repo (read at request time, always the
    // committed bytes): https://astragal-api.onrender.com/ops/reverify.mjs
    // Once Builder 3's copy deploys, both URLs serve identical bytes.
    if (req.method === 'GET' && path === '/ops/reverify.mjs') {
      const src = await readFile(new URL('../../ops/reverify.mjs', import.meta.url), 'utf8');
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=3600' });
      res.end(src);
      return;
    }
    // ---- reads ------------------------------------------------------------
    if (req.method === 'GET' && path === '/api/health') {
      if (!checkLimit(res, 'read', ip)) return;
      return send(res, 200, { ok: true, ...(await health()) }, CACHE_NONE);
    }
    if (req.method === 'GET' && path === '/api/rounds') {
      if (!checkLimit(res, 'read', ip)) return;
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') ?? 20)));
      const instance = url.searchParams.get('instance') ?? 'live';
      return send(res, 200, { ok: true, rounds: await latestRounds(limit, instance) }, CACHE_ROUND);
    }
    const roundMatch = path.match(/^\/api\/round\/(\d+)$/);
    if (req.method === 'GET' && roundMatch) {
      if (!checkLimit(res, 'read', ip)) return;
      const instance = url.searchParams.get('instance') ?? 'live';
      return send(res, 200, { ok: true, ...(await roundSnapshot(Number(roundMatch[1]), instance)) }, CACHE_ROUND);
    }
    const archiveMatch = path.match(/^\/api\/round\/(\d+)\/archive$/);
    if (req.method === 'GET' && archiveMatch) {
      const instance = url.searchParams.get('instance') ?? 'live';
      const doc = await readArchive(Number(archiveMatch[1]), instance, contractFor(instance)?.address);
      if (!doc) return send(res, 404, { ok: false, error: { code: 'NotArchived', message: 'round not archived yet' } });
      return send(res, 200, { ok: true, archive: doc }, CACHE_ARCHIVE);
    }
    if (req.method === 'GET' && path === '/api/seats') {
      if (!checkLimit(res, 'read', ip)) return;
      const instance = url.searchParams.get('instance') ?? 'live';
      return send(res, 200, { ok: true, ...(await seatTable(instance)) }, CACHE_SEATS);
    }
    const envMatch = path.match(/^\/api\/envelopes\/(\d+)\/(0x[0-9a-fA-F]{40})$/);
    if (req.method === 'GET' && envMatch) {
      if (!checkLimit(res, 'read', ip)) return;
      const instance = url.searchParams.get('instance') ?? 'live';
      // Mirror only, never source of truth (Spec 2.6).
      return send(res, 200, { ok: true, source: 'chain-logs-mirror', envelopes: await envelopesFor(Number(envMatch[1]), envMatch[2], instance) }, CACHE_MIRROR);
    }
    const abMatch = path.match(/^\/api\/lab\/ab\/(\d+)$/);
    if (req.method === 'GET' && abMatch) {
      if (!checkLimit(res, 'read', ip)) return;
      return send(res, 200, { ok: true, ...(await abArms(Number(abMatch[1]))) }, CACHE_MIRROR);
    }
    // P15: async relay-job status (202 + polling). 404 on an unknown id —
    // including a job lost to a server restart (jobs are in-memory only).
    const jobMatch = path.match(/^\/api\/jobs\/([0-9a-f]{32})$/);
    if (req.method === 'GET' && jobMatch) {
      if (!checkLimit(res, 'read', ip)) return;
      const job = getJob(jobMatch[1]);
      if (!job) return send(res, 404, { ok: false, error: { code: 'NotFound', message: 'unknown job id (it may predate a server restart)' } });
      return send(res, 200, { ok: true, job: jobPublic(job) }, CACHE_NONE);
    }
    if (req.method === 'GET' && path === '/api/stats') {
      if (!checkLimit(res, 'read', ip)) return;
      return send(res, 200, { ok: true, ...(await stats()) }, CACHE_MIRROR);
    }
    // Read-only: the relayer gas limits this deploy actually runs with.
    // Lets anyone verify a limit change landed without sending a tx
    // (Builder 2 #2, 2026-11-29 — the GAS_RECONSTRUCT audit). No secrets.
    if (req.method === 'GET' && path === '/api/gas-limits') {
      if (!checkLimit(res, 'read', ip)) return;
      return send(res, 200, { ok: true, gasLimits: {
        GAS_COMMIT_GUEST: config.GAS_COMMIT_GUEST,
        GAS_COMMIT_ANCHOR: config.GAS_COMMIT_ANCHOR,
        GAS_ACK: config.GAS_ACK,
        GAS_REVEAL: config.GAS_REVEAL,
        GAS_FINALIZE: config.GAS_FINALIZE,
        GAS_SETTLE: config.GAS_SETTLE,
        GAS_OPEN: config.GAS_OPEN,
        GAS_CLOSE_ACKS: config.GAS_CLOSE_ACKS,
        GAS_POST_SHARE: config.GAS_POST_SHARE,
        GAS_RECONSTRUCT: config.GAS_RECONSTRUCT,
      } }, CACHE_NONE);
    }
    // ---- proof (Builder 1 #1, 2026-11-29) ---------------------------------
    // Every proof link on the site points here: explore.qore.network
    // cannot resolve an EVM hash (Cosmos-hash lookup only, Mainnet
    // default, no testnet URL form) — see evidence/proof-links/PROOF_LINKS.md.
    // These reads return the live Diana receipt + the derived Cosmos hash
    // + the explorer URL with the Testnet-switch note. Immutable txs are
    // cached by the proof module; addresses re-read every 5 min.
    const proofTxMatch = path.match(/^\/api\/proof\/tx\/(0x[0-9a-fA-F]{64}|[0-9a-fA-F]{64})$/);
    if (req.method === 'GET' && proofTxMatch) {
      if (!checkLimit(res, 'read', ip)) return;
      return send(res, 200, await proofTx(proofTxMatch[1]), CACHE_ARCHIVE);
    }
    if (req.method === 'GET' && path.startsWith('/api/proof/tx/')) {
      return send(res, 400, { ok: false, error: { code: 'BadHash', message: 'expected 0x + 64 hex chars' } });
    }
    const proofAddrMatch = path.match(/^\/api\/proof\/address\/(0x[0-9a-fA-F]{40})$/);
    if (req.method === 'GET' && proofAddrMatch) {
      if (!checkLimit(res, 'read', ip)) return;
      return send(res, 200, await proofAddress(proofAddrMatch[1]), CACHE_MIRROR);
    }
    if (req.method === 'GET' && path.startsWith('/api/proof/address/')) {
      return send(res, 400, { ok: false, error: { code: 'BadAddress', message: 'expected 0x + 40 hex chars' } });
    }
    // ---- proxy ------------------------------------------------------------
    if (path === '/rpc' && req.method === 'POST') {
      if (!checkLimit(res, 'proxy', ip)) return;
      const body = await readJson(req);
      const r = await proxyRpc(body);
      res.writeHead(r.status, { 'content-type': r.contentType });
      return res.end(r.body);
    }
    if (path.startsWith('/rest/') && req.method === 'GET') {
      if (!checkLimit(res, 'proxy', ip)) return;
      const restPath = path.slice('/rest'.length);
      const r = await proxyRest(restPath, url.search);
      res.writeHead(r.status, { 'content-type': r.contentType });
      return res.end(r.body);
    }
    // ---- writes -----------------------------------------------------------
    if (req.method !== 'POST') return send(res, 404, { ok: false, error: { code: 'NotFound', message: 'route not found' } });
    const body = await readJson(req);
    if (path === '/api/sponsor') {
      if (!checkLimit(res, 'sponsor', ip)) return;
      if (!sponsorEnabled()) throw httpError(503, 'SponsorDisabled', 'sponsor disabled by kill switch');
      const b = parseBody(sponsorBody, body);
      needRelay();
      if (!config.SPONSOR_CONTRACT) throw httpError(503, 'ContractUnset', 'sponsor contract not configured');
      // Classical proof: sig over "ASTRAGAL_SPONSOR_V1|<account>|<utc day>" verified off-chain here.
      const day = new Date().toISOString().slice(0, 10);
      const { verifyMessage } = await import('viem');
      const ok = await verifyMessage({ address: b.account, message: `ASTRAGAL_SPONSOR_V1|${b.account}|${day}`, signature: b.sig }).catch(() => false);
      if (!ok) throw httpError(400, 'BadSponsorProof', 'sponsor signature does not match account/day');
      const r = await relay({ address: config.SPONSOR_CONTRACT, abi: SPONSOR_ABI, functionName: 'drip', args: [b.account], gas: config.GAS_OPEN });
      return send(res, 200, { ok: true, ...r });
    }
    if (path === '/api/commit/guest') {
      if (!checkLimit(res, 'commit', ip)) return;
      const b = parseBody(commitGuestBody, body);
      needRelay();
      const c = contractOr503('live');
      const r = await relay({ address: c.address, abi: ASTRAGAL_ABI, functionName: 'commitGuest', args: [BigInt(b.round), b.guest, b.secretCommit, BigInt(b.deadline), b.sig], gas: config.GAS_COMMIT_GUEST });
      return send(res, 200, { ok: true, ...r });
    }
    if (path === '/api/commit/anchor') {
      if (!checkLimit(res, 'commit', ip)) return;
      const b = parseBody(commitAnchorBody, body);
      needRelay();
      const c = contractOr503('live');
      // Root check off-chain (contract recomputes too; fail fast here).
      const { sharesRootOf, envelopesRootOf } = await import('./proto.mjs');
      const sharesRoot = sharesRootOf(b.shareCommits);
      const envelopesRoot = envelopesRootOf(b.envelopes);
      if (envelopesRoot.toLowerCase() !== b.envelopesRoot.toLowerCase()) throw httpError(400, 'BadEnvelopes', 'envelopesRoot does not match envelopes');
      const jobArgs = { address: c.address, abi: ASTRAGAL_ABI, functionName: 'commitAnchor', args: [BigInt(b.round), b.anchor, b.secretCommit, b.shareCommits, b.envelopesRoot, b.refundTo, BigInt(b.deadline), b.sig, b.envelopes], value: anchorBondWei(), gas: config.GAS_COMMIT_ANCHOR };
      // P15: 202 + status polling by default — the receipt wait runs in the
      // background instead of holding this request open. ?sync=1 keeps the
      // old blocking 200 for scripts that need the txHash in one round trip.
      if (url.searchParams.get('sync') === '1') {
        const r = await relay(jobArgs);
        return send(res, 200, { ok: true, sharesRoot, ...r });
      }
      const job = createJob('commit-anchor', `round ${b.round} anchor ${b.anchor}`);
      runRelayJob(job, () => relay(jobArgs)); // no await: receipt wait is background
      return send(res, 202, { ok: true, jobId: job.id, status: 'pending', poll: `/api/jobs/${job.id}`, sharesRoot });
    }
    if (path === '/api/reveal/guest' || path === '/api/reveal/anchor') {
      if (!checkLimit(res, 'reveal', ip)) return;
      const isGuest = path.endsWith('/guest');
      const b = parseBody(isGuest ? revealGuestBody : revealAnchorBody, body);
      needRelay();
      const c = contractOr503('live');
      // 425 if the reveal window has not opened (a client bug must never publish a secret early).
      const snap = await roundSnapshot(b.round, 'live');
      const head = snap.asOfBlock;
      if (isGuest && head < snap.commitEnd) throw httpError(425, 'TooEarly', `guest reveal opens at block ${snap.commitEnd}`);
      if (!isGuest && head < snap.ackEnd) throw httpError(425, 'TooEarly', `anchor reveal opens at block ${snap.ackEnd}`);
      const r = isGuest
        ? await relay({ address: c.address, abi: ASTRAGAL_ABI, functionName: 'revealGuest', args: [BigInt(b.round), b.guest, BigInt(b.secret)], gas: config.GAS_REVEAL })
        : await relay({ address: c.address, abi: ASTRAGAL_ABI, functionName: 'revealAnchor', args: [BigInt(b.round), b.anchor, BigInt(b.secret), b.seed, b.shareCommits], gas: config.GAS_REVEAL });
      return send(res, 200, { ok: true, ...r });
    }
    if (path === '/api/ack') {
      if (!checkLimit(res, 'ack', ip)) return;
      const b = parseBody(ackBody, body);
      needRelay();
      const c = contractOr503('live');
      // Relayer-only, never the keeper fallback: on chain `ack` skips the ML-DSA
      // check when msg.sender is the seat's keeper (Astragal.sol), and the first
      // fallback sender IS keeperOf(9, 1) — a keeper-sent ack would accept an
      // unauthenticated POST /api/ack. While the relayer window is down this
      // answers 503 RelayerWindowUnavailable, and the keeper's own loop sends its
      // ack directly from its window (keeper/keeper.mjs), signed with its own key.
      const r = await relay({ address: c.address, abi: ASTRAGAL_ABI, functionName: 'ack', args: [BigInt(b.round), b.seat, b.mask, BigInt(b.deadline), b.sig], gas: config.GAS_ACK, keeperFallback: false });
      return send(res, 200, { ok: true, ...r });
    }
    if (path === '/api/share') {
      if (!checkLimit(res, 'ack', ip)) return;
      const b = parseBody(shareBody, body);
      needRelay();
      const c = contractOr503('live');
      const r = await relay({ address: c.address, abi: ASTRAGAL_ABI, functionName: 'postShare', args: [BigInt(b.round), b.anchor, b.seat, BigInt(b.y), b.shareCommits], gas: config.GAS_POST_SHARE });
      return send(res, 200, { ok: true, ...r });
    }
    if (path === '/api/reconstruct') {
      if (!checkLimit(res, 'ack', ip)) return;
      const b = parseBody(reconstructBody, body);
      needRelay();
      const c = contractOr503('live');
      const r = await relay({ address: c.address, abi: ASTRAGAL_ABI, functionName: 'reconstruct', args: [BigInt(b.round), b.anchor, b.seats, BigInt(b.sClaim), b.shareCommits], gas: config.GAS_RECONSTRUCT });
      return send(res, 200, { ok: true, ...r });
    }
    if (['/api/open', '/api/close-acks', '/api/finalize', '/api/settle'].includes(path)) {
      if (!checkLimit(res, 'driver', ip)) return;
      needRelay();
      const c = contractOr503('live');
      let r; let openMine = false;
      try {
        // Lazy per-path: the old object literal evaluated EVERY branch's
        // parseBody eagerly, so /api/open {} 400'd on close-acks' missing
        // `round` (found live 2026-11-29). Only the matched path parses.
        let fn, args, gas;
        if (path === '/api/open') {
          if (!acquireOpen()) throw httpError(409, 'OpenInFlight', 'An open request is already being processed.');
          openMine = true;
          const views = viewsFor('live');
          const [lastRaw, head] = await Promise.all([publicClient.readContract({ ...views, functionName: 'lastRound' }), headBlock()]);
          const last = Number(lastRaw);
          let lastStatus = null; let lastOpenBlock = 0;
          if (last > 0) {
            const raw = await publicClient.readContract({ ...views, functionName: 'round', args: [BigInt(last)] });
            lastOpenBlock = Number(raw[0]); lastStatus = Number(raw[2]) === 1 ? 'Open' : 'Closed';
          }
          const gate = checkOpenAllowed({ workerUp: isWorkerUp(), head, last, lastStatus, lastOpenBlock, cooldownMin: config.OPEN_COOLDOWN_MIN });
          if (!gate.ok) throw httpError(gate.status, gate.code, gate.message);
          [fn, args, gas] = ['openRound', [], config.GAS_OPEN];
        }
        else if (path === '/api/close-acks') { [fn, args, gas] = ['closeAcks', [BigInt(parseBody(idBody('round'), body).round)], config.GAS_CLOSE_ACKS]; }
        else if (path === '/api/finalize') { [fn, args, gas] = ['finalize', [BigInt(parseBody(idBody('round'), body).round)], config.GAS_FINALIZE]; }
        else {
          if (!/^0x[0-9a-fA-F]{40}$/.test(body.anchor ?? '')) throw httpError(400, 'BadRequest', 'settle needs round + anchor address');
          [fn, args, gas] = ['settleAnchor', [BigInt(body.round), body.anchor], config.GAS_SETTLE];
        }
        r = await relay({ address: c.address, abi: ASTRAGAL_ABI, functionName: fn, args, gas });
      } finally { if (openMine) releaseOpen(); }
      if (path === '/api/finalize') {
        // Archive every finalized round (Spec 2.6).
        try {
          const snap = await roundSnapshot(body.round, 'live');
          if (snap.status === 'Finalized') await archiveRound(body.round, 'live', snap, await roundLogs(body.round, 'live'), c.address);
        } catch { /* archiving must not fail the response */ }
      }
      return send(res, 200, { ok: true, ...r });
    }
    if (path === '/api/raffle/enter') {
      if (!checkLimit(res, 'commit', ip)) return;
      const b = parseBody(raffleEnterBody, body);
      needRelay();
      if (!config.RAFFLE_LIVE) throw httpError(503, 'ContractUnset', 'raffle not configured');
      const r = await relay({ address: config.RAFFLE_LIVE, abi: RAFFLE_ABI, functionName: 'enterSigned', args: [BigInt(b.raffleId), b.entrant, BigInt(b.deadline), b.sig], gas: config.GAS_COMMIT_GUEST });
      return send(res, 200, { ok: true, ...r });
    }
    if (path === '/api/dice/play') {
      if (!checkLimit(res, 'commit', ip)) return;
      const b = parseBody(dicePlayBody, body);
      needRelay();
      if (!config.DICE_LIVE) throw httpError(503, 'ContractUnset', 'dice not configured');
      const r = await relay({ address: config.DICE_LIVE, abi: DICE_ABI, functionName: 'play', args: [BigInt(b.round), b.player, BigInt(b.deadline), b.sig], gas: config.GAS_REVEAL });
      return send(res, 200, { ok: true, ...r });
    }
    if (path === '/api/fulfil') {
      if (!checkLimit(res, 'driver', ip)) return;
      const b = parseBody(fulfilBody, body);
      needRelay();
      if (!config.ROUTER_LIVE) throw httpError(503, 'ContractUnset', 'router not configured');
      const r = await relay({ address: config.ROUTER_LIVE, abi: ROUTER_ABI, functionName: 'fulfil', args: [BigInt(b.id)], gas: config.GAS_SETTLE });
      return send(res, 200, { ok: true, ...r });
    }
    if (path === '/api/raffle/create' || path === '/api/raffle/draw') {
      if (!checkLimit(res, 'driver', ip)) return;
      needRelay();
      if (!config.RAFFLE_LIVE) throw httpError(503, 'ContractUnset', 'raffle not configured');
      const fn = path.endsWith('/create') ? 'createRaffle' : 'draw';
      const args = fn === 'draw' ? [BigInt(parseBody(idBody('raffleId'), body).raffleId)] : [];
      const r = await relay({ address: config.RAFFLE_LIVE, abi: RAFFLE_ABI, functionName: fn, args, gas: config.GAS_OPEN });
      return send(res, 200, { ok: true, ...r });
    }
    return send(res, 404, { ok: false, error: { code: 'NotFound', message: 'route not found' } });
  } catch (err) {
    const { status, body } = errorBody(err);
    return send(res, status, body);
  }
});

// A/B fault-demo arms (Spec 2.17), computed server-side from logs;
// the browser recomputes independently.
async function abArms(roundId) {
  const c = contractFor('lab');
  if (!c) throw httpError(503, 'ContractUnset', 'LAB contract not configured');
  const snap = await roundSnapshot(roundId, 'lab');
  const logs = await roundLogs(roundId, 'lab');
  const terms = [];
  const droppedTerms = [];
  let abortedAnchor = null;
  for (const l of logs) {
    if (l.event === 'GuestRevealed' || l.event === 'AnchorRevealed') {
      terms.push(termOf(roundId, l.args.guest ?? l.args.anchor, l.args.secret));
    }
    if (l.event === 'AnchorReconstructed') {
      abortedAnchor = l.args.anchor;
      terms.push(termOf(roundId, l.args.anchor, l.args.secret));
    }
  }
  // Drop arm: same terms minus the reconstructed anchor's term.
  const dropTerms = abortedAnchor
    ? terms.filter((_, i) => {
        const recon = logs.find((l) => l.event === 'AnchorReconstructed');
        return !(recon && termOf(roundId, recon.args.anchor, recon.args.secret) === terms[i]);
      })
    : terms;
  const acc = xorTerms(terms);
  const dropAcc = xorTerms(dropTerms);
  const chainValue = snap.value;
  const treatment = valueOf(c.address, roundId, acc, snap.anchorsIncluded, snap.guestsIncluded);
  const drop = valueOf(c.address, roundId, dropAcc, snap.anchorsIncluded - (abortedAnchor ? 1 : 0), snap.guestsIncluded);
  return {
    round: roundId, instance: 'lab', chainValue,
    treatment: { value: treatment, acc, matchesChain: treatment.toLowerCase() === (chainValue ?? '').toLowerCase() },
    control: { value: treatment, note: 'control = treatment: reconstruction returns exactly the secret the anchor would have revealed (hash preimage uniqueness); the browser recomputes the cooperating counterfactual from the reconstruct preimage' },
    drop: { value: drop, acc: dropAcc, differsFromChain: drop.toLowerCase() !== (chainValue ?? '').toLowerCase() },
    abortedAnchor,
  };
}

async function stats() {
  const v = viewsFor('live');
  if (!v) return { lastRound: 0, finalized: 0 };
  const [last, head] = await Promise.all([
    publicClient.readContract({ ...v, functionName: 'lastRound' }).then(Number),
    headBlock(),
  ]);
  return { lastRound: last, headBlock: head };
}

server.listen(config.PORT, config.HOST, () => {
  // Never log secrets; only presence + addresses.
  console.log(JSON.stringify({ service: 'astragal-backend', port: config.PORT, network: config.NETWORK, chainId: config.CHAIN_ID, relayEnabled: relayEnabled(), hasRelayerKey: hasRelayerKey() }));
  // Instant-navigation rule (user standing order 2026-11-29): prime the
  // server-side caches at boot so the first real navigation after a
  // deploy/restart is a warm hit, not a ~3 s cold Diana round-trip.
  // Fire-and-forget; a failed prime just means the first request is cold.
  latestRounds(20, 'live').catch(() => {});
  seatTable('live').catch(() => {});
  startAutoDrive();
  let stopWorker = () => {};
  try { stopWorker = startWorker(); } catch (err) { console.error(JSON.stringify({ service: 'astragal-worker', event: 'start-failed', msg: String(err?.message ?? err).slice(0, 120) })); }
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { stopWorker(); process.exit(0); });
});
