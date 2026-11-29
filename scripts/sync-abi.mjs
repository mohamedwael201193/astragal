// scripts/sync-abi.mjs — copy the frozen ABIs (gate 2.G) to every consumer.
//
//   node scripts/sync-abi.mjs            # copy contracts/abi/*.json to the three consumers
//   node scripts/sync-abi.mjs --check    # fail (exit 1) if any copy drifts from contracts/abi
//
// Destinations (JSON copies; the per-consumer .mjs wrappers that import
// them are owned by the frontend/backend/keeper agents — the ABI swap runs
// off the freeze, it does not rewrite call sites):
//   frontend/src/abi/*.json, backend/src/abi/*.json, keeper/lib/abi/*.json
// Source of truth is always contracts/abi/*.json + FREEZE.json. No secrets.
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'contracts', 'abi');
const DESTS = [
  join(ROOT, 'frontend', 'src', 'abi'),
  join(ROOT, 'backend', 'src', 'abi'),
  join(ROOT, 'keeper', 'lib', 'abi'),
];

async function main() {
  const check = process.argv.includes('--check');
  const files = (await readdir(SRC)).filter((f) => f.endsWith('.json')).sort();
  if (files.length === 0) throw new Error(`no ABIs in ${SRC} — run contracts/script/export-abi.mjs first`);
  let drift = 0;
  for (const dest of DESTS) {
    await mkdir(dest, { recursive: true });
    for (const f of files) {
      const srcPath = join(SRC, f);
      const destPath = join(dest, f);
      if (check) {
        let existing;
        try {
          existing = await readFile(destPath, 'utf8');
        } catch {
          console.error(`MISSING ${destPath}`);
          drift++;
          continue;
        }
        const src = await readFile(srcPath, 'utf8');
        if (existing !== src) {
          console.error(`DRIFT ${destPath}`);
          drift++;
        }
      } else {
        await copyFile(srcPath, destPath);
      }
    }
    if (!check) console.log(`synced ${files.length} files -> ${dest}`);
  }
  if (check) {
    if (drift > 0) {
      console.error(`sync-abi --check FAILED: ${drift} drift(s)`);
      process.exit(1);
    }
    console.log(`sync-abi --check OK: ${files.length} ABIs in sync at ${DESTS.length} destinations`);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
