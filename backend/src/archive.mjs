// Finalized-round archiving (Spec 2.6 / Phase 6 step 10).
// Logs get pruned (blocks before 8,790,799 were pruned for another team),
// so every finalized round is archived to
// evidence/rounds/<core8>-<instance>-<round>.json (keyed by core address, since
// round numbers restart on each deployment).
// On Render the disk is ephemeral: the archive is also served back through
// /api/rounds/:id/archive and the driver re-archives from logs into the repo.
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'evidence', 'rounds');

const core8 = (a) => String(a ?? '').toLowerCase().replace(/^0x/, '').slice(0, 8) || 'unknown';

export async function archiveRound(roundId, instance, snapshot, logs, core) {
  await mkdir(dir, { recursive: true });
  const doc = {
    schema: 'astragal-round-v1', network: 'diana-testnet', instance,
    core: core ?? null, round: Number(roundId), archivedAt: new Date().toISOString(),
    snapshot, logs,
  };
  const path = join(dir, `${core8(core)}-${instance}-${roundId}.json`);
  await writeFile(path, JSON.stringify(doc, null, 2));
  return path;
}

export async function readArchive(roundId, instance, core) {
  const read = async (file) => {
    try { return JSON.parse(await readFile(join(dir, file), 'utf8')); } catch { return null; }
  };
  const exact = await read(`${core8(core)}-${instance}-${roundId}.json`);
  if (exact) return exact;
  // Fallback: any archive for this instance + round (e.g. a previous deployment's
  // file after a redeploy), so older archives keep serving. The core is inside the file.
  try {
    const suffix = `-${instance}-${roundId}.json`;
    const hit = (await readdir(dir)).find((f) => f.endsWith(suffix));
    if (hit) return await read(hit);
  } catch { /* no archive dir */ }
  return null;
}
