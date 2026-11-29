// Sync the TEAM address file to the backend copy (Spec 2.16).
//   node scripts/sync-accounts.mjs
// Source (canonical, append-only): ops/accounts.json
//   {"accounts": [{"address": "0x...", "role": "...", "label": "TEAM"}, ...]}
// Targets:
//   backend/config/own-accounts.json (what backend/src/seats.mjs reads)
//   frontend/src/data/own.json (what reverify R14 compares against;
//     shape {generatedAt, source, accounts} with accounts verbatim)
// One source, all copies — the 2026-11-29 red main was this drift: the
// sponsor re-deploy replaced the old sponsor in the backend copy while
// ops/accounts.json kept both, and the frontend copy kept the old one;
// R14 failed on every CI run until the sync covered all three.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'ops', 'accounts.json');
const DST = join(ROOT, 'backend', 'config', 'own-accounts.json');
const DST_FRONTEND = join(ROOT, 'frontend', 'src', 'data', 'own.json');

const raw = await readFile(SRC, 'utf8');
let data;
try {
  data = JSON.parse(raw);
} catch {
  console.error(`sync-accounts: ${SRC} is not valid JSON`);
  process.exit(1);
}
if (!data || !Array.isArray(data.accounts)) {
  console.error('sync-accounts: expected {"accounts": [...]}');
  process.exit(1);
}
const seen = new Set();
for (const a of data.accounts) {
  if (typeof a?.address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(a.address)) {
    console.error(`sync-accounts: bad address entry: ${JSON.stringify(a)}`);
    process.exit(1);
  }
  if (typeof a.role !== 'string' || a.role.length === 0) {
    console.error(`sync-accounts: entry ${a.address} has no role`);
    process.exit(1);
  }
  const lower = a.address.toLowerCase();
  if (seen.has(lower)) {
    console.error(`sync-accounts: duplicate address ${a.address}`);
    process.exit(1);
  }
  seen.add(lower);
}
const out = {
  accounts: data.accounts,
  note: 'Generated from ops/accounts.json by scripts/sync-accounts.mjs (Builder 1). Backend copy for TEAM labels. Empty until accounts exist.',
};
await writeFile(DST, JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log(`sync-accounts: ${data.accounts.length} TEAM address(es) -> ${DST}`);
const outFrontend = {
  generatedAt: new Date().toISOString(),
  source: 'ops/accounts.json verbatim (R14 compares the two)',
  accounts: data.accounts,
};
await writeFile(DST_FRONTEND, JSON.stringify(outFrontend, null, 2) + '\n', 'utf8');
console.log(`sync-accounts: ${data.accounts.length} TEAM address(es) -> ${DST_FRONTEND}`);
