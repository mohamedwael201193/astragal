// Renew the house accounts' EVM authorisation windows (Spec 6.3).
//
//   node ops/renew-windows.mjs --secrets-json /path/house.json [--below-blocks 3000]
//
// The secrets file is {"k1".."k4","anchor"} each {secp, pqcSecret, kemSeed}
// (mode 600, never committed, never printed). In production the same logic runs
// inside the API process as the window keeper (keeper/window-keeper.mjs).
import { readFileSync } from 'node:fs';
import { renewIfNeeded } from '../keeper/window-keeper.mjs';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };

const raw = flag('--secrets-json') ? readFileSync(flag('--secrets-json'), 'utf8') : process.env.KEEPER_SECRETS_JSON;
if (!raw) { console.error('usage: renew-windows.mjs --secrets-json <file>  (or set KEEPER_SECRETS_JSON)'); process.exit(2); }
const secretsByName = JSON.parse(raw);
const only = flag('--only');
const belowBlocks = Number(flag('--below-blocks') ?? 3000);
const targets = (process.env.WINDOW_TARGETS ?? [process.env.ASTRAGAL_LIVE, process.env.REGISTRY_LIVE].filter(Boolean).join(','))
  .split(',').map((t) => t.trim()).filter(Boolean);

for (const name of Object.keys(secretsByName)) {
  if (only && name !== only) continue;
  try {
    const r = await renewIfNeeded(name, secretsByName[name], { belowBlocks, allowedTargets: targets });
    console.log(JSON.stringify({ name, qor1: r.qor1, renewed: r.renewed, txHash: r.txHash ?? null, remainingBlocks: r.status?.remainingBlocks, remainingTxs: r.status?.remainingTxs, expiryHeight: r.status?.expiryHeight, allowedTargets: targets.length }));
  } catch (err) {
    console.log(JSON.stringify({ name, error: String(err?.message ?? err).slice(0, 300) }));
  }
}
