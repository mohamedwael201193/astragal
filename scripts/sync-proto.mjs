// Sync the canonical proto package into the backend copy (gate 1.G/2.G).
//   node scripts/sync-proto.mjs
// Source (canonical): packages/proto/src/*.mjs
// Target: backend/src/proto/ (backend/src/proto.mjs is the old scaffold
//   single file; the backend switches to this directory after the freeze).
// Copies only the *.mjs files present in the source dir, creates the
// target dir if missing, and never deletes other files in the target.
// Run after any packages/proto change, before the backend is deployed.
import { mkdir, readdir, copyFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'packages', 'proto', 'src');
const DST = join(ROOT, 'backend', 'src', 'proto');

const files = (await readdir(SRC)).filter((f) => f.endsWith('.mjs')).sort();
if (files.length === 0) {
  console.error(`sync-proto: no .mjs files in ${SRC}`);
  process.exit(1);
}
await mkdir(DST, { recursive: true });
for (const f of files) {
  await copyFile(join(SRC, f), join(DST, f));
  console.log(`sync-proto: ${f} -> backend/src/proto/${f}`);
}
console.log(`sync-proto: ${files.length} file(s) synced`);
