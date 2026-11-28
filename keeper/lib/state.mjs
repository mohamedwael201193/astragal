// Keeper/anchor state file (mode 600). Holds handled (round, anchor) pairs
// and, for anchors, (s, seed) until the round settles — then erased.
// NEVER printed, never logged, never committed.
import { readFile, writeFile, chmod } from 'node:fs/promises';

export async function loadState(path, fallback = {}) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return fallback; }
}
export async function saveState(path, state) {
  await writeFile(path, JSON.stringify(state, null, 2), { mode: 0o600 });
  await chmod(path, 0o600);
}
export function eraseRoundSecrets(state, round) {
  if (state.secrets) delete state.secrets[String(round)];
  return state;
}
