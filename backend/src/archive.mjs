// Finalized-round archiving (Spec 2.6 / Phase 6 step 10).
// Logs get pruned (blocks before 8,790,799 were pruned for another team),
// so every finalized round is archived to evidence/rounds/<n>.json.
// On Render the disk is ephemeral: the archive is also served back through
// /api/rounds/:id/archive and the driver re-archives from logs into the repo.
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'evidence', 'rounds');

export async function archiveRound(roundId, instance, snapshot, logs) {
  await mkdir(dir, { recursive: true });
  const doc = {
    schema: 'astragal-round-v1', network: 'diana-testnet', instance,
    round: Number(roundId), archivedAt: new Date().toISOString(),
    snapshot, logs,
  };
  const path = join(dir, `${instance}-${roundId}.json`);
  await writeFile(path, JSON.stringify(doc, null, 2));
  return path;
}

export async function readArchive(roundId, instance) {
  try {
    return JSON.parse(await readFile(join(dir, `${instance}-${roundId}.json`), 'utf8'));
  } catch {
    return null;
  }
}
