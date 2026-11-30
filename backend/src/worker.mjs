// Round worker: runs the four house keepers and the house anchor next to the API so a round
// can open, commit, ack, reveal and finalize with nobody at a terminal. It supervises the
// SAME keeper/keeper.mjs and keeper/anchor.mjs programs the team ran by hand (no second
// implementation): each runs as a child process, restarted with a backoff when it exits.
// autodrive.mjs still opens rounds and closes acks / finalizes; this file adds the keepers.
//
// Safety:
//  - Off unless KEEPER_WORKER=1 and DRIVE_PAUSED != 1 and KEEPER_SECRETS_JSON parses to the
//    expected shape. Diana testnet only (CHAIN_ID 9800), checked here.
//  - Keys come from ONE env var (KEEPER_SECRETS_JSON = {"k1":{secp,pqcSecret,kemSeed},...,"anchor":{...}}),
//    are written to a 0700 temp dir with mode 0600 files and never logged. Child output is
//    passed through a redactor that drops any line containing key material.
//  - Stale-round guard (staleGuard): a round still Open well past reconEnd is closed as Failed
//    through the permissionless finalize, and the closure is logged with its tx hash.
//  - A child restart inside the same instance is safe: the anchor saves its (s, seed) state to
//    a file and can still reveal. A redeploy or instance restart wipes /tmp, so do not
//    redeploy mid-round: that round's anchor then forfeits.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.mjs';
import { headBlock } from './chain.mjs';
import { relay } from './relayer.mjs';
import { contractFor, viewsFor, latestRounds } from './round.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const KEEPER_DIR = join(here, '..', '..', 'keeper');
const SECRET_DIR = '/tmp/astragal-worker';
export const KEY_RE = /^0x[0-9a-fA-F]{64}$/;
export const HEX_RE = /^(0x)?[0-9a-fA-F]{64}$/;
export const NAMES = ['k1', 'k2', 'k3', 'k4', 'anchor'];

function log(event, extra = {}) {
  console.log(JSON.stringify({ service: 'astragal-worker', event, ...extra }));
}

/** Pure: validate the secrets JSON without echoing any of it. Returns { ok, reason }. */
export function validateSecrets(raw) {
  let j;
  try { j = JSON.parse(raw); } catch { return { ok: false, reason: 'KEEPER_SECRETS_JSON is not JSON (not shown)' }; }
  if (!j || typeof j !== 'object') return { ok: false, reason: 'KEEPER_SECRETS_JSON has the wrong shape' };
  for (const n of NAMES) {
    const s = j[n];
    if (!s || !KEY_RE.test(String(s.secp ?? '')) || !HEX_RE.test(String(s.pqcSecret ?? '')) || !HEX_RE.test(String(s.kemSeed ?? ''))) {
      return { ok: false, reason: `entry ${n} is missing or malformed (not shown)` };
    }
  }
  return { ok: true, parsed: j };
}

/** Pure: every form a secret can show up in: raw, 0x-stripped, lowercase of each. */
export function secretForms(values) {
  const out = new Set();
  for (const v of values) {
    const raw = String(v ?? '');
    if (raw.length < 8) continue;
    const bare = raw.replace(/^0x/i, '');
    for (const f of [raw, bare, raw.toLowerCase(), bare.toLowerCase()]) out.add(f);
  }
  return [...out];
}

/** Pure: drop any output line that contains key material in any form. */
export function redact(line, secretValues) {
  const lower = line.toLowerCase();
  for (const v of secretForms(secretValues)) {
    if (line.includes(v) || lower.includes(v.toLowerCase())) return '[line withheld: contained key material]';
  }
  return line;
}

/** Pure: restart delay, doubles from 5 s to a 60 s ceiling. */
export function backoffMs(failures) {
  return Math.min(60_000, 5_000 * 2 ** Math.max(0, failures - 1));
}

/** Pure: is a round stale enough to close as Failed? status 1 = Open; head must be past reconEnd + grace. */
export function isStale(status, head, reconEnd, graceBlocks = 20) {
  return status === 1 && reconEnd > 0 && head > reconEnd + graceBlocks;
}

/** Pure: from [{round,status,reconEnd}], every Open round past reconEnd + grace, oldest first. */
export function staleRounds(rounds, head, grace = 20) {
  return rounds.filter((r) => isStale(r.status, head, r.reconEnd, grace)).map((r) => r.round).sort((a, b) => a - b);
}

const MAX_STALE_PER_TICK = 3;

function supervise(name, args, env, secretValues, children) {
  let failures = 0;
  let stopped = false;
  let timer = null;
  const scheduleRestart = (wait) => {
    if (stopped) return;
    timer = setTimeout(start, wait);
    timer.unref?.();
  };
  const start = () => {
    if (stopped) return;
    const t0 = Date.now();
    let child;
    try {
      child = spawn(process.execPath, args, { cwd: join(SECRET_DIR, name), env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      failures += 1;
      log('child-spawn-failed', { name });
      scheduleRestart(backoffMs(failures));
      return;
    }
    children.add(child);
    log('child-start', { name, pid: child.pid });
    const pipe = (stream) => {
      let buf = '';
      stream.on('data', (d) => {
        buf += d.toString();
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (line.trim()) console.log(JSON.stringify({ service: 'astragal-worker', child: name, line: redact(line, secretValues).slice(0, 300) }));
        }
      });
    };
    pipe(child.stdout); pipe(child.stderr);
    let handled = false;
    const after = (code, why) => {
      if (handled) return;
      handled = true;
      children.delete(child);
      failures = Date.now() - t0 > 120_000 ? 0 : failures + 1;
      const wait = name === 'anchor' && code === 0 ? 20_000 : backoffMs(failures);
      log(why, { name, code, restartInMs: wait });
      scheduleRestart(wait);
    };
    child.on('error', () => after(null, 'child-error'));
    child.on('exit', (code) => after(code, 'child-exit'));
  };
  start();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}

const staleLogged = new Map(); // round -> last log ms (throttle)

async function staleGuard() {
  const core = contractFor('live');
  const views = viewsFor('live');
  if (!core || !views) return;
  // Cached snapshots (round.mjs); a stale cache entry at worst makes finalize answer 422, which is skipped.
  const snaps = await latestRounds(20, 'live');
  const head = await headBlock();
  const rounds = snaps.map((x) => ({ round: x.round, status: x.status === 'Open' ? 1 : 0, reconEnd: x.reconEnd }));
  for (const r of staleRounds(rounds, head).slice(0, MAX_STALE_PER_TICK)) {
    try {
      const tx = await relay({ address: core.address, abi: core.abi, functionName: 'finalize', args: [BigInt(r)], gas: config.GAS_FINALIZE });
      log('stale-round-closed', { round: r, txHash: tx.txHash, block: tx.blockNumber });
    } catch (err) {
      // 422 = contract says not yet / already done; 503 = relayer window not available. Both expected, log at most every 10 min per round.
      if (err?.status === 422 || err?.status === 503) continue;
      const now = Date.now();
      if (now - (staleLogged.get(r) ?? 0) < 600_000) continue;
      staleLogged.set(r, now);
      log('stale-close-error', { round: r, status: err?.status, msg: String(err?.message ?? err).slice(0, 160) });
    }
  }
}

export function startWorker() {
  const noop = () => {};
  if (process.env.KEEPER_WORKER !== '1') return noop;
  if (config.DRIVE_PAUSED === '1') { log('disabled', { reason: 'DRIVE_PAUSED=1' }); return noop; }
  if (String(config.CHAIN_ID) !== '9800') { log('refused', { reason: 'not Diana testnet' }); return noop; }
  const v = validateSecrets(process.env.KEEPER_SECRETS_JSON ?? '');
  if (!v.ok) { log('disabled', { reason: v.reason }); return noop; }
  if (!existsSync(join(KEEPER_DIR, 'keeper.mjs'))) { log('disabled', { reason: 'keeper programs not found next to backend' }); return noop; }
  mkdirSync(SECRET_DIR, { recursive: true, mode: 0o700 });
  chmodSync(SECRET_DIR, 0o700);
  const secretValues = [];
  for (const n of NAMES) {
    const dir = join(SECRET_DIR, n);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const f = join(dir, 'secrets.json');
    writeFileSync(f, JSON.stringify(v.parsed[n]), { mode: 0o600 });
    chmodSync(f, 0o600);
    secretValues.push(...Object.values(v.parsed[n]).map(String));
  }
  const port = process.env.PORT ?? '3000';
  const env = {
    PATH: process.env.PATH,
    NODE_ENV: 'production',
    API_URL: `http://127.0.0.1:${port}`,
    ASTRAGAL_LIVE: process.env.ASTRAGAL_LIVE, REGISTRY_LIVE: process.env.REGISTRY_LIVE, VIEWS_LIVE: process.env.VIEWS_LIVE,
  };
  const children = new Set();
  const stops = [];
  ['k1', 'k2', 'k3', 'k4'].forEach((n, i) => {
    stops.push(supervise(n, [join(KEEPER_DIR, 'keeper.mjs'), 'run', '--seat', String(i + 1), '--secrets', join(SECRET_DIR, n, 'secrets.json'), '--state', join(SECRET_DIR, n, 'state.json')], env, secretValues, children));
  });
  stops.push(supervise('anchor', [join(KEEPER_DIR, 'anchor.mjs'), 'run', '--secrets', join(SECRET_DIR, 'anchor', 'secrets.json'), '--bond-from', 'relayer', '--relay', env.API_URL, '--rounds', '1', '--state', join(SECRET_DIR, 'anchor', 'state.json')], env, secretValues, children));
  log('started', { keepers: 4, anchor: 1 });
  let busy = false;
  const guard = setInterval(async () => {
    if (busy || config.DRIVE_PAUSED === '1') return;
    busy = true;
    try { await staleGuard(); } catch (err) { log('guard-error', { msg: String(err?.message ?? err).slice(0, 160) }); } finally { busy = false; }
  }, 30_000);
  guard.unref?.();
  return function stop() {
    clearInterval(guard);
    for (const f of stops) f();
    for (const c of children) { try { c.kill('SIGTERM'); } catch { /* already gone */ } }
    try { rmSync(SECRET_DIR, { recursive: true, force: true }); } catch { /* best effort */ }
    log('stopped');
  };
}
