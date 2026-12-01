#!/usr/bin/env node
/**
 * sync-rounds.mjs — J1-19 keep-current step (2026-11-29).
 *
 * The archive lagged the chain three times (J1-16b → J1-17 → J1-19) because
 * every fix was a one-round hand catch-up with no process behind it. This
 * script is the process: it fetches live `/api/rounds` and appends any round
 * missing from `frontend/src/data/rounds.json`, in the established record
 * shape. It runs as the frontend `prebuild` step, so the deployed snapshot
 * is current as of every deploy by construction.
 *
 * Rules (the archive must never invent data):
 * - NEVER modify an existing entry. Hand-verified records (tx hashes,
 *   causes, valueOk) are not overwritten by API data. If the API disagrees
 *   with a recorded round's status, warn on stderr and leave it alone.
 * - New rounds come ONLY from the live API, with exactly the fields the API
 *   reports: status, openBlock, counts, value (null stays null).
 * - `finalizeBlock` / `txs` are NOT in the API response, so new records get
 *   `finalizeBlock: null` and `txs: {}` — null, never guessed.
 * - `valueOk` is null for script-added rounds: the script does not re-verify
 *   a value against the chain (that is ops/reverify.mjs / the reviewer's job).
 *   The frontend renders null honestly ("has not been recomputed yet").
 * - `cause` is set only for the zero-commit Failed shape the API proves
 *   (anchorCount 0, guestCount 0, value null), in the same words as rounds
 *   14–17. Anything else gets `cause: null` and a note saying so.
 *
 * RELIABILITY (2026-11-29 fix: a cold Render free/starter instance took
 * longer than one 15 s attempt, the sync failed soft and a deploy shipped a
 * snapshot that stopped at round 21):
 * - the API is woken first (GET /api/health) and every request is retried
 *   (6 attempts, 25 s each, growing pause) so a cold start does not lose;
 * - if the backend is STILL unreachable / non-200 / wrong shape, the script
 *   prints a loud boxed warning on stderr, keeps the committed rounds.json
 *   (stale but correct) and exits 0, so a deploy is never blocked by the
 *   archive. Opt in to a hard failure with SYNC_ROUNDS_FAIL_BUILD=1 (exit 1);
 * - rounds the API reports in a state the archive cannot record (for example
 *   a long-Open round) are listed in a summary line, never silently dropped.
 * An unreadable committed rounds.json still only warns (nothing to sync into).
 *
 * If no new rounds exist, the file is left untouched (no generatedAt churn).
 *
 * Env:
 *   ASTRAGAL_API_URL — backend origin, default
 *     https://astragal-api.onrender.com (also in vercel.json CSP
 *     connect-src). Point it at a dead URL to test the fail-soft path.
 *
 * Run by hand: `node frontend/scripts/sync-rounds.mjs`
 * Run by the build: `prebuild` in frontend/package.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_URL = process.env.ASTRAGAL_API_URL ?? 'https://astragal-api.onrender.com';
const ROUNDS_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'rounds.json');
const FETCH_TIMEOUT_MS = 25_000;
const ATTEMPTS = 6;
const FAIL_BUILD = process.env.SYNC_ROUNDS_FAIL_BUILD === '1';
const ZERO_HASH = `0x${'0'.repeat(64)}`;

const STATUS_CODE = { Finalized: 2, Failed: 3 };
// Round numbers repeat across deployments. Every record carries the core it
// belongs to, and the app keeps only the live core's rounds (labels.tsx), so a
// record written without a core is invisible to every page.
const DEPLOYMENTS_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'deployments.json');
const LIVE_CORE = JSON.parse(readFileSync(DEPLOYMENTS_PATH, 'utf8')).contracts.astragal.address.toLowerCase();

function warn(msg) {
  console.warn(`[sync-rounds] WARN: ${msg}`);
}

async function fetchOnce(path) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_URL}${path}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`GET ${path} -> HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Best effort: a first request wakes a cold instance; its failure is not final. */
async function wakeApi() {
  try {
    await fetchOnce('/api/health');
  } catch (err) {
    warn(`wake-up ping did not answer (${err.message}) — retrying the real request`);
  }
}

async function getJsonWithRetry(path) {
  let last;
  for (let i = 1; i <= ATTEMPTS; i += 1) {
    try {
      return await fetchOnce(path);
    } catch (err) {
      last = err;
      warn(`attempt ${i}/${ATTEMPTS} failed (${err.message})`);
      if (i < ATTEMPTS) await sleep(3000 * i);
    }
  }
  throw last;
}

async function main() {
  let data;
  try {
    data = JSON.parse(readFileSync(ROUNDS_PATH, 'utf8'));
  } catch (err) {
    // Fail-soft: a missing/unreadable committed file must not fail the build.
    warn(`cannot read committed rounds.json (${err.message}) — leaving it untouched`);
    return;
  }
  if (!Array.isArray(data.rounds)) {
    warn('committed rounds.json has no rounds array — leaving it untouched');
    return;
  }
  // Key by live-core round only: another core's round 31 is not the live round 31.
  const recorded = new Map(data.rounds.filter((r) => (r.core ?? '').toLowerCase() === LIVE_CORE).map((r) => [r.round, r]));
  const others = data.rounds.filter((r) => (r.core ?? '').toLowerCase() !== LIVE_CORE);

  let apiRounds;
  try {
    await wakeApi();
    const body = await getJsonWithRetry('/api/rounds?limit=100');
    if (!body || !Array.isArray(body.rounds)) throw new Error('unexpected shape: no rounds array');
    apiRounds = body.rounds;
  } catch (err) {
    const msg = `live /api/rounds unreachable after ${ATTEMPTS} attempts (${err.message})`;
    if (FAIL_BUILD) {
      console.error(`[sync-rounds] ERROR: ${msg}. SYNC_ROUNDS_FAIL_BUILD=1, failing the build.`);
      process.exit(1);
    }
    console.error('[sync-rounds] ============================================================');
    console.error(`[sync-rounds] WARNING: ${msg}.`);
    console.error('[sync-rounds] The committed rounds.json is kept as is, so this deploy ships a STALE archive.');
    console.error('[sync-rounds] Set SYNC_ROUNDS_FAIL_BUILD=1 to fail the build instead.');
    console.error('[sync-rounds] ============================================================');
    return;
  }

  const nowIso = new Date().toISOString();
  const added = [];
  const skipped = [];
  for (const api of apiRounds) {
    const n = api.round;
    if (typeof n !== 'number') continue;
    if (api.instance && api.instance !== 'live') continue;
    const existing = recorded.get(n);
    if (existing) {
      if (existing.statusName && api.status && existing.statusName !== api.status) {
        warn(`round ${n}: recorded status ${existing.statusName} != live ${api.status} — recorded entry kept as-is`);
      }
      continue;
    }
    if (!(api.status in STATUS_CODE)) {
      warn(`round ${n}: unknown live status ${JSON.stringify(api.status)} — skipped, never invented`);
      skipped.push(n);
      continue;
    }
    const guests = api.guestsIncluded ?? api.guestCount ?? 0;
    const anchors = api.anchorsIncluded ?? api.anchorCount ?? 0;
    // A zero hash is not a value — normalize it to null before any test.
    const value = api.value === ZERO_HASH ? null : (api.value ?? null);
    const zeroCommitFailed = api.status === 'Failed' && anchors === 0 && guests === 0 && value === null;
    const record = {
      core: LIVE_CORE,
      round: n,
      status: STATUS_CODE[api.status],
      statusName: api.status,
      value,
      valueOk: null,
      ready: api.ready ?? api.status === 'Finalized',
      guestsIncluded: guests,
      anchorsIncluded: anchors,
      isStrong: api.strong ?? false,
      openBlock: api.openBlock ?? null,
      finalizeBlock: null,
      txs: {},
      cause: zeroCommitFailed
        ? `Zero commits: live /api/rounds reports anchorCount 0, guestCount 0, value null (asOfBlock ${api.asOfBlock ?? 'unknown'}); the round closed Failed — the same zero-participant shape as rounds 1 and 10.`
        : null,
      note: `Recorded from the live /api/rounds snapshot ${nowIso.slice(0, 16)}Z. Open/finalize tx hashes not recorded — null, never guessed.${api.status === 'Finalized' ? ' Value copied from the live API, not re-verified on chain (valueOk null).' : ''}`,
    };
    recorded.set(n, record);
    added.push(n);
  }

  if (skipped.length) warn(`rounds not archived because the API reports a state the archive cannot record: ${skipped.join(', ')}`);
  if (added.length === 0) {
    console.log('[sync-rounds] rounds.json already current — no change.');
    return;
  }
  added.sort((a, b) => a - b);
  data.rounds = [...others, ...recorded.values()].sort((a, b) => a.round - b.round || (a.core === LIVE_CORE ? 1 : -1));
  data.generatedAt = nowIso;
  const stamp = `live /api/rounds snapshot for round${added.length > 1 ? 's' : ''} ${added.join(', ')} (${nowIso.slice(0, 10)})`;
  if (!data.source.includes(stamp)) data.source = `${data.source} + ${stamp}`;
  writeFileSync(ROUNDS_PATH, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`[sync-rounds] added round(s) ${added.join(', ')} from live /api/rounds; rounds.json now ends at round ${Math.max(...added)}.`);
}

await main();
