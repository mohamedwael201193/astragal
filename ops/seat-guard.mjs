// ops/seat-guard.mjs — independence guard (Spec 2.16, J1-02).
// Prints the computed independence status; exit 1 if TEAM + TEAM-FUNDED
// seat holders > 4; prints rotation advice when OUTSIDE >= 1 and TEAM > 2.
// Used by CI, the driver and reverify R17. Reads /api/seats (chain state).
// Pure Node, no deps.
// J1-08 (2026-11-29): default API is the LIVE Render backend, NOT
// localhost:3000 — the judge runs this standalone against production with
// no env set, and localhost:3000 ECONNREFUSED. Override with API_URL for
// a local backend. The Vercel site URL must NOT be used here: its /api/*
// serves the SPA HTML, not JSON (C-23).
const api = (process.env.API_URL ?? 'https://astragal-api.onrender.com').replace(/\/$/, '');
const instance = (process.argv.find((a) => a.startsWith('--instance=')) ?? '--instance=live').split('=')[1];

const res = await fetch(`${api}/api/seats?instance=${instance}`);
if (!res.ok) { console.error(`seat-guard: seats fetch failed HTTP ${res.status}`); process.exit(1); }
const j = await res.json();
const team = j.counts?.teamSeats ?? 0;
const outside = j.counts?.outsideSeats ?? 0;
console.log(`independence status (${instance}): ${j.independenceStatus}`);
console.log(`seats: TEAM+TEAM-FUNDED=${team} OUTSIDE=${outside} independent funding groups=${j.counts?.independentFundingGroups ?? 0} occupied=${j.counts?.occupiedSeats ?? 0}/${j.seats?.length ?? 5}`);
if (team > 4) {
  console.error('FAIL: TEAM + TEAM-FUNDED seat holders > 4 — vacate a TEAM seat before claiming independence');
  process.exit(1);
}
if (outside >= 1 && team > 2) {
  console.log(`ROTATION ADVICE: ${outside} outside seat(s) held and TEAM=${team} > 2 — a TEAM keeper should run leaveSeat so an outsider can claim the seat (target TEAM <= 2, OUTSIDE >= 3 for INDEPENDENT).`);
}
if (j.independenceStatus === 'TEAM-HEAVY') {
  console.log('NOTE: internal status is TEAM-HEAVY — public wording is “Operator-run on testnet · open to bond” on /, /judges, the README and the film. Do not claim more.');
}
process.exit(0);
