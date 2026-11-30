// FROZEN ABIs (gate 2.G, commit 15f6327, source 6a35229, solc 0.8.28).
// Loads contracts/abi/*.json as synced by scripts/sync-abi.mjs and FAILS
// FAST at import if any abiSha256 drifts from FREEZE.json — a stale or
// hand-edited ABI must never silently relay against the wrong contract.
// The pre-freeze scaffold (transcribed from Spec 3.6) is gone: the frozen
// core NO LONGER contains the view/digest functions — those live in
// AstragalViews (VIEWS_ABI) and must be read from the Views address, not
// the core. See backend/src/round.mjs viewsFor().
// Do not hand-edit: re-run contracts/script/export-abi.mjs + sync-abi.mjs.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

function loadFrozen(name) {
  const freeze = JSON.parse(readFileSync(new URL('./FREEZE.json', import.meta.url), 'utf8'));
  const entry = freeze.contracts[name];
  if (!entry) throw new Error(`frozen ABI ${name} missing from FREEZE.json`);
  const doc = JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8'));
  const hash = createHash('sha256').update(JSON.stringify(doc.abi)).digest('hex');
  if (hash !== doc.abiSha256) throw new Error(`frozen ABI ${name}: abiSha256 mismatch in ${name}.json`);
  if (hash !== entry.abiSha256) throw new Error(`frozen ABI ${name}: abiSha256 drift vs FREEZE.json`);
  if (doc.frozenAt !== freeze.frozenAt || doc.sourceCommit !== freeze.sourceCommit) {
    throw new Error(`frozen ABI ${name}: freeze stamp drift vs FREEZE.json`);
  }
  return doc.abi;
}

export const ASTRAGAL_ABI = loadFrozen('Astragal');
export const VIEWS_ABI = loadFrozen('AstragalViews');

const FREEZE = JSON.parse(readFileSync(new URL('./FREEZE.json', import.meta.url), 'utf8'));
export const ABI_FREEZE = {
  gate: FREEZE.gate,
  frozenAt: FREEZE.frozenAt,
  sourceCommit: FREEZE.sourceCommit,
  solc: FREEZE.solc,
};
