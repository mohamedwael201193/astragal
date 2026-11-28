// ops/seats.mjs — seat table snapshot for the frontend (RECORDED).
// node ops/seats.mjs [--instance live|lab]
// Fetches GET /api/seats from the API and writes frontend/src/data/seats.json.
// The computed independence status comes from the API (chain state), never typed.
import { writeFile, mkdir } from 'node:fs/promises';

const api = (process.env.API_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const instance = (process.argv.find((a) => a.startsWith('--instance=')) ?? '--instance=live').split('=')[1];
const res = await fetch(`${api}/api/seats?instance=${instance}`);
if (!res.ok) { console.error(`seats fetch failed: HTTP ${res.status}`); process.exit(1); }
const j = await res.json();
await mkdir('frontend/src/data', { recursive: true });
await writeFile('frontend/src/data/seats.json', JSON.stringify(j, null, 2));
console.log(JSON.stringify({ instance, independenceStatus: j.independenceStatus, counts: j.counts, asOfBlock: j.asOfBlock }));
