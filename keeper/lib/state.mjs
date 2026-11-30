// Keeper/anchor state file (mode 600). Holds handled (round, anchor) pairs
// and, for anchors, (s, seed) until the round settles — then erased.
// NEVER printed, never logged, never committed.
import { readFile, writeFile, chmod, rename } from 'node:fs/promises';

export async function loadState(path, fallback = {}) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return fallback; }
}
export async function saveState(path, state) {
  // Temp file then rename, so a crash mid-write never leaves a half-written state file.
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, path);
}
export function eraseRoundSecrets(state, round) {
  if (state.secrets) delete state.secrets[String(round)];
  return state;
}

/** Older rounds still held in anchor state: erase those past revealEnd, reveal those inside [ackEnd, revealEnd). `timings` maps round -> [open, commitEnd, ackEnd, revealEnd]. */
export function sweepPlan(heldRounds, lastRound, head, timings) {
  const erase = [];
  const reveal = [];
  for (const r of heldRounds) {
    if (Number(r) === Number(lastRound)) continue;
    const t = timings[r];
    if (!t) continue;
    if (head >= t[3]) erase.push(String(r));
    else if (head >= t[2]) reveal.push(String(r));
  }
  return { erase, reveal };
}
