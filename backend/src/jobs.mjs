// Async relay jobs (P15: the plan's 202 + status-polling fallback).
//
// The probe's premise was false (no Vercel function — the backend runs on
// Render, where a blocking receipt wait only ties up one long-lived
// process), but the fallback is still the right shape: a relay write that
// waits up to a full round-trip on chain should not hold the caller's HTTP
// request open. POST /api/commit/anchor now answers 202 immediately with a
// job id; GET /api/jobs/:id reports pending / mined / failed. ?sync=1 keeps
// the old blocking 200 behaviour for scripts that need it.
//
// Honest limits (read before relying on this):
// - Jobs live in process memory only. A Render restart wipes pending jobs:
//   a poll after a restart 404s (unknown job id) and the client must check
//   the chain / re-submit. Re-submitting a commit is fail-closed (the
//   contract rejects a duplicate commit in simulation, 422, nothing sent),
//   but the job id itself is NOT a durable receipt — the mined tx hash on
//   chain is.
// - The background send still runs relay() (simulate first, then send, then
//   wait for the receipt). A simulation failure lands in job.error with the
//   relay's own code (e.g. SimulationReverted) — the 202 only means the job
//   was accepted, never that the tx will mine.
import { randomBytes } from 'node:crypto';

const MAX_JOBS = 500;
const jobs = new Map(); // id -> job (insertion-ordered; oldest pruned first)

export function createJob(kind, label) {
  const id = randomBytes(16).toString('hex');
  const now = new Date().toISOString();
  const job = {
    id, kind, label, status: 'pending',
    txHash: null, blockNumber: null, gasUsed: null, error: null,
    createdAt: now, updatedAt: now,
  };
  jobs.set(id, job);
  if (jobs.size > MAX_JOBS) {
    for (const [k, v] of jobs) {
      if (v.status !== 'pending') { jobs.delete(k); break; }
    }
  }
  return job;
}

export function getJob(id) {
  return jobs.get(id) ?? null;
}

// Copy for the wire: callers must not mutate the stored job.
export function jobPublic(job) {
  return job ? { ...job } : null;
}

// Run the real relay send in the background; record the outcome on the job.
// `send` is () => relay({...}) in the server, a stub in tests. Never throws.
export async function runRelayJob(job, send) {
  try {
    const r = await send();
    job.status = 'mined';
    job.txHash = r.txHash ?? null;
    job.blockNumber = r.blockNumber ?? null;
    job.gasUsed = r.gasUsed ?? null;
  } catch (err) {
    job.status = 'failed';
    job.error = { code: err?.code ?? 'UpstreamError', message: String(err?.message ?? err).slice(0, 300) };
  }
  job.updatedAt = new Date().toISOString();
  return job;
}
